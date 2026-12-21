import * as NodeSqlite from "node:sqlite";

type Step = {
  start?: number;
  end?: number;
  lastStart?: number;
  hasTool?: boolean;
  reply?: boolean;
};

function streamedItem(type: string) {
  return type === "agentMessage" || type === "reasoning" || type === "plan";
}

// Only timestamps and event kinds leave SQLite. Restrict the read to the indexed thread
// and turn window, and require complete, ordered item pairs within a sampling request.
function nativeSteps(file: string, thread: string, turn: string, from: number, to: number) {
  const steps: Step[] = [];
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
    let open = false;
    let count = 0;
    for (const { at, event } of rows.iterate(
      thread,
      Math.floor(from / 1000),
      Math.ceil(to / 1000),
      turn,
    )) {
      if (++count > 8192 || typeof at !== "number") return [];
      if (event === null) continue;
      const step = steps.at(-1);
      if (event === "request") {
        if (open || (step && step.end === undefined)) return [];
        steps.push({});
      } else if (!step || open === (event === "start")) {
        return [];
      } else if (event === "start") {
        step.start ??= at;
        open = true;
      } else {
        step.end = at;
        open = false;
      }
    }
    if (open) steps.pop();
    return steps;
  } catch {
    // Logging can be disabled, rotated, or use a different schema.
    return [];
  }
}

export class CodexDecodeTiming {
  private current: Step = {};
  private readonly steps: Array<Step & { reportedAt: number }> = [];
  private incomplete = false;

  started(type: string, at: number) {
    if (streamedItem(type)) {
      this.current.start ??= at;
      this.current.lastStart = at;
      this.current.reply = type === "agentMessage";
      delete this.current.end;
    } else if (
      type !== "userMessage" &&
      type !== "contextCompaction" &&
      type !== "subAgentActivity"
    ) {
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
        ? nativeSteps(file, thread, turn, startedAt, last.reportedAt)
        : [];
    let total = 0;
    let previous = startedAt;
    for (const [index, step] of this.steps.entries()) {
      const sample = native[index];
      let start = step.start;
      let end = step.end;
      if (
        sample?.start !== undefined &&
        sample.end !== undefined &&
        sample.start >= previous &&
        sample.end <= step.reportedAt &&
        sample.end > sample.start &&
        (native[index + 1] !== undefined || sample.end >= (step.lastStart ?? 0))
      ) {
        start = sample.start;
        end = sample.end;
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
}
