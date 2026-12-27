import * as NodeSqlite from "node:sqlite";
import * as DateTime from "effect/DateTime";
import type * as Path from "effect/Path";

export function resolveCodexLogPath(
  hostPath: Path.Path,
  environment: Readonly<Record<string, string | undefined>>,
  homePath: string | undefined,
  defaultCodexHome: string | undefined,
): string | undefined {
  const sqliteHome =
    environment.CODEX_SQLITE_HOME?.trim() ||
    homePath ||
    environment.CODEX_HOME?.trim() ||
    defaultCodexHome;
  return sqliteHome ? hostPath.join(sqliteHome, "logs_2.sqlite") : undefined;
}

type Step = {
  start?: number;
  end?: number;
  lastStart?: number;
  hasTool?: boolean;
  reply?: boolean;
  steered?: boolean;
};

type Report = Step & { reportedAt: number };

function streamedItem(type: string) {
  return type === "agentMessage" || type === "reasoning" || type === "plan";
}

// Only timestamps and event kinds leave SQLite. Restrict the read to the indexed thread
// and turn window.
function nativeSteps(file: string, thread: string, turn: string, from: number, reports: Report[]) {
  const steps: Step[] = [];
  const last = reports.at(-1);
  if (!last) return [];
  try {
    using db = new NodeSqlite.DatabaseSync(file, { readOnly: true });
    const rows = db.prepare(`
      SELECT ts * 1000 + round(ts_nanos / 1000000.0) AS at,
        CASE
          WHEN target = 'feedback_tags' AND instr(feedback_log_body, 'endpoint="/responses"') THEN 'request'
          WHEN target = 'codex_core::stream_events_utils' AND instr(feedback_log_body, 'from="output_item_done"') THEN 'end'
          WHEN target = 'codex_core::stream_events_utils' AND instr(feedback_log_body, 'Output item item_type=') THEN 'start'
        END AS event
      FROM logs
      WHERE thread_id = ? AND ts BETWEEN ? AND ?
        AND target IN ('feedback_tags', 'codex_core::stream_events_utils')
        AND instr(feedback_log_body, 'turn_id=' || ?)
      ORDER BY ts, ts_nanos, id LIMIT 8193`);
    let step: Step | undefined;
    let index = 0;
    let count = 0;
    for (const { at, event } of rows.iterate(
      thread,
      Math.floor(from / 1000),
      Math.ceil(last.reportedAt / 1000),
      turn,
    )) {
      if (++count > 8192 || typeof at !== "number") return [];
      if (event === null || at > last.reportedAt) continue;
      if (event === "request") {
        step = {};
      } else if (!step) {
        return [];
      } else if (event === "start") {
        if (step.start === undefined) {
          // A retry can abandon a stream without reporting usage. Only replace an
          // unfinished attempt within the same usage window.
          while ((reports[index]?.reportedAt ?? Infinity) < at) index++;
          if (index > steps.length || steps[index]?.end !== undefined) return [];
          step.start = at;
          steps[index] = step;
        } else if (step.end === undefined) {
          return [];
        }
        delete step.end;
      } else {
        if (step.start === undefined || step.end !== undefined) return [];
        step.end = at;
      }
    }
    return steps;
  } catch {
    // Logging can be disabled, rotated, or use a different schema.
    return [];
  }
}

export class CodexDecodeTiming {
  private hostTurnStartedAtMs: number | undefined;
  private firstTokenLatencyMs: number | undefined;
  private current: Step = {};
  private readonly steps: Report[] = [];
  private incomplete = false;

  constructor(hostTurnStartedAt?: DateTime.Utc) {
    if (hostTurnStartedAt !== undefined) {
      this.hostTurnStartedAtMs = DateTime.toEpochMillis(hostTurnStartedAt);
    }
  }

  markHostTurnStarted(at: DateTime.Utc | undefined): void {
    if (at !== undefined && this.hostTurnStartedAtMs === undefined) {
      this.hostTurnStartedAtMs = DateTime.toEpochMillis(at);
    }
  }

  recordFirstToken(receivedAt: DateTime.Utc): void {
    if (this.hostTurnStartedAtMs === undefined) return;
    const elapsed = DateTime.toEpochMillis(receivedAt) - this.hostTurnStartedAtMs;
    if (elapsed >= 0) {
      this.firstTokenLatencyMs = Math.min(this.firstTokenLatencyMs ?? elapsed, elapsed);
    }
  }

  started(type: string, at: number) {
    if (streamedItem(type)) {
      this.current.start ??= at;
      this.current.lastStart = at;
      this.current.reply = type === "agentMessage";
      delete this.current.end;
    } else if (type === "userMessage") {
      const previous = this.steps.at(-1);
      if (previous && this.current.start === undefined) previous.steered = true;
    } else if (type !== "contextCompaction" && type !== "subAgentActivity") {
      this.current.hasTool = true;
    }
  }

  completed(type: string, at: number) {
    if (!streamedItem(type)) return;
    if (this.current.start !== undefined) {
      this.current.end = at;
      return;
    }
    const previous = this.steps.at(-1);
    if (
      previous?.lastStart !== undefined &&
      previous.end === undefined &&
      at >= previous.lastStart &&
      at <= previous.reportedAt
    )
      previous.end = at;
  }

  usage(outputDelta: number, lastOutput: number, reportedAt: number) {
    if (outputDelta <= 0) return;
    if (outputDelta !== lastOutput) this.incomplete = true;
    this.steps.push({ ...this.current, reportedAt });
    this.current = {};
  }

  duration(file: string | undefined, thread: string, turn: string, startedAt: number) {
    const last = this.steps.at(-1);
    if (!last || this.incomplete || this.current.start !== undefined) return undefined;
    // Some calls never surface as tool items. Closing the visible text alone then cuts
    // off the time spent generating arguments.
    const native =
      file && thread && turn && (this.steps.length > 1 || last.end === undefined || last.hasTool)
        ? nativeSteps(file, thread, turn, startedAt, this.steps)
        : [];
    let total = 0;
    let previous = startedAt;
    for (const [index, step] of this.steps.entries()) {
      const sample = native[index];
      // Steering can stop an in-flight item without item_done. The usage event
      // closes that response before Codex accepts the new message.
      const sampleEnd =
        sample?.end ?? (step.steered && !step.hasTool ? step.reportedAt : undefined);
      let start = step.start;
      let end = step.end;
      if (
        sample?.start !== undefined &&
        sampleEnd !== undefined &&
        sample.start >= previous &&
        sampleEnd <= step.reportedAt &&
        sampleEnd > sample.start &&
        (native[index + 1] !== undefined || sampleEnd >= (step.lastStart ?? 0))
      ) {
        start = sample.start;
        end = sampleEnd;
      } else if (step !== last || step.hasTool) {
        return undefined;
      } else if (step.reply) {
        // The final reply's usage can arrive before item/completed or the log flush.
        end ??= step.reportedAt;
      }
      if (
        start === undefined ||
        end === undefined ||
        start < previous ||
        end <= start ||
        end > step.reportedAt
      )
        return undefined;
      total += end - start;
      previous = step.reportedAt;
    }
    return total;
  }

  turnTimingFields(
    status: string,
    file: string | undefined,
    thread: string | null | undefined,
    turn: string,
    startedAt: DateTime.Utc,
  ): {
    readonly decodeDurationMs?: number;
    readonly firstTokenLatencyMs?: number;
  } {
    const decodeDurationMs =
      status === "completed" && thread != null
        ? this.duration(file, thread, turn, DateTime.toEpochMillis(startedAt))
        : undefined;
    return {
      ...(decodeDurationMs === undefined ? {} : { decodeDurationMs }),
      ...(this.firstTokenLatencyMs === undefined
        ? {}
        : { firstTokenLatencyMs: this.firstTokenLatencyMs }),
    };
  }
}
