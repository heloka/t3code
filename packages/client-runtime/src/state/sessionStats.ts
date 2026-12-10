import type { OrchestrationV2ProviderTurn, OrchestrationV2TurnItem } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

const TOKEN_FIELDS = [
  "inputTokens",
  "cachedInputTokens",
  "cacheCreationTokens",
  "outputTokens",
  "reasoningTokens",
] as const;

type TokenField = (typeof TOKEN_FIELDS)[number];
type StatsTurn = Pick<
  OrchestrationV2ProviderTurn,
  | "id"
  | "status"
  | "startedAt"
  | "completedAt"
  | "turnTokenUsage"
  | "firstTokenLatencyMs"
  | "decodeDurationMs"
>;
type StatsItem = Pick<
  OrchestrationV2TurnItem,
  "type" | "providerTurnId" | "startedAt" | "completedAt" | "toolNonExecutionKind"
>;

export type SessionStats = Readonly<Record<TokenField, number | null>> & {
  readonly turnCount: number;
  readonly stepCount: number;
  readonly totalTokens: number | null;
  readonly uncachedInputTokens: number | null;
  readonly cacheHitRate: number | null;
  readonly tokensPerSecond: number | null;
  readonly firstTokenLatencyMs: number | null;
  readonly modelTimeMs: number | null;
  readonly toolTimeMs: number | null;
  readonly modelThinkingPercent: number | null;
  readonly toolExecutionPercent: number | null;
};

type StatsTotals = Record<TokenField, number | null> & {
  turnCount: number;
  stepCount: number;
  uncachedInputTokens: number;
  hasUnknownUncachedInput: boolean;
  cacheRateReads: number;
  cacheRateInput: number;
  firstTokenLatencyMs: number;
  firstTokenSamples: number;
  wallMs: number;
  toolMs: number;
  rateElapsedMs: number;
  rateOutputTokens: number;
};

function emptyTotals(): StatsTotals {
  return {
    turnCount: 0,
    stepCount: 0,
    inputTokens: null,
    cachedInputTokens: null,
    cacheCreationTokens: null,
    outputTokens: null,
    reasoningTokens: null,
    uncachedInputTokens: 0,
    hasUnknownUncachedInput: false,
    cacheRateReads: 0,
    cacheRateInput: 0,
    firstTokenLatencyMs: 0,
    firstTokenSamples: 0,
    wallMs: 0,
    toolMs: 0,
    rateElapsedMs: 0,
    rateOutputTokens: 0,
  };
}

function summarize(totals: StatsTotals): SessionStats {
  const {
    wallMs,
    toolMs,
    rateElapsedMs,
    rateOutputTokens,
    uncachedInputTokens,
    hasUnknownUncachedInput,
    cacheRateReads,
    cacheRateInput,
    firstTokenLatencyMs,
    firstTokenSamples,
    ...stats
  } = totals;
  const toolExecutionPercent = wallMs > 0 ? (toolMs / wallMs) * 100 : null;
  return {
    ...stats,
    totalTokens:
      stats.inputTokens === null && stats.outputTokens === null
        ? null
        : (stats.inputTokens ?? 0) + (stats.outputTokens ?? 0),
    uncachedInputTokens:
      stats.inputTokens === null || hasUnknownUncachedInput ? null : uncachedInputTokens,
    cacheHitRate: cacheRateInput > 0 ? (cacheRateReads / cacheRateInput) * 100 : null,
    tokensPerSecond: rateElapsedMs > 0 ? rateOutputTokens / (rateElapsedMs / 1_000) : null,
    firstTokenLatencyMs: firstTokenSamples > 0 ? firstTokenLatencyMs / firstTokenSamples : null,
    modelTimeMs: wallMs > 0 ? wallMs - toolMs : null,
    toolTimeMs: wallMs > 0 ? toolMs : null,
    modelThinkingPercent: toolExecutionPercent === null ? null : 100 - toolExecutionPercent,
    toolExecutionPercent,
  };
}

function isExecution(type: StatsItem["type"]): boolean {
  return (
    type === "command_execution" ||
    type === "dynamic_tool" ||
    type === "file_change" ||
    type === "file_search" ||
    type === "web_search" ||
    type === "subagent"
  );
}

function isHumanWait(type: StatsItem["type"]): boolean {
  return (
    type === "approval_request" ||
    type === "user_input_request" ||
    type === "secret_request" ||
    type === "link_request" ||
    type === "feedback_request" ||
    type === "handoff_request"
  );
}

function isActivityStep(type: StatsItem["type"]): boolean {
  return (
    type === "reasoning" ||
    type === "proposed_plan" ||
    type === "todo_list" ||
    type === "compaction"
  );
}

function epochMillis(time: StatsItem["startedAt"]): number | null {
  const ms = time === null ? NaN : DateTime.toEpochMillis(time);
  return Number.isFinite(ms) ? ms : null;
}

type Interval = readonly [start: number, end: number];
type TurnActivity = {
  stepCount: number;
  execution: Interval[];
  wait: Interval[];
  overhead: Interval[];
  firstOutputAt: number | null;
};

function mergedDuration(intervals: readonly Interval[], start: number, end: number): number {
  if (intervals.length === 0) return 0;
  const sorted = [...intervals].sort(([a], [b]) => a - b);
  let duration = 0;
  let coveredUntil = start;
  for (const [from, to] of sorted) {
    const clippedStart = Math.max(coveredUntil, from);
    const clippedEnd = Math.min(end, to);
    if (clippedEnd > clippedStart) {
      duration += clippedEnd - clippedStart;
      coveredUntil = clippedEnd;
    }
  }
  return duration;
}

function addTurn(totals: StatsTotals, turn: StatsTotals) {
  totals.turnCount += turn.turnCount;
  totals.stepCount += turn.stepCount;
  for (const key of TOKEN_FIELDS) {
    const tokens = turn[key];
    if (tokens !== null) totals[key] = (totals[key] ?? 0) + tokens;
  }
  totals.wallMs += turn.wallMs;
  totals.toolMs += turn.toolMs;
  totals.uncachedInputTokens += turn.uncachedInputTokens;
  totals.hasUnknownUncachedInput ||= turn.hasUnknownUncachedInput;
  totals.cacheRateReads += turn.cacheRateReads;
  totals.cacheRateInput += turn.cacheRateInput;
  totals.firstTokenLatencyMs += turn.firstTokenLatencyMs;
  totals.firstTokenSamples += turn.firstTokenSamples;
  totals.rateElapsedMs += turn.rateElapsedMs;
  totals.rateOutputTokens += turn.rateOutputTokens;
}

function reportedTokens(tokens: number | undefined): number | null {
  return tokens !== undefined && Number.isFinite(tokens) && tokens >= 0 ? tokens : null;
}

export function deriveSessionStats(
  providerTurns: readonly StatsTurn[],
  turnItems: readonly StatsItem[],
  options?: { readonly hasMoreHistory?: boolean },
): { readonly session: SessionStats; readonly latestTurn: SessionStats | null } {
  const truncatedBoundaryTurnId =
    options?.hasMoreHistory === true
      ? (turnItems.find((item) => item.providerTurnId !== null)?.providerTurnId ?? null)
      : null;
  const activityByTurn = new Map<StatsTurn["id"], TurnActivity>();
  for (const item of turnItems) {
    if (item.providerTurnId === null) continue;
    const execution = isExecution(item.type);
    const wait = isHumanWait(item.type);
    const overhead = item.type === "compaction" || item.type === "handoff";
    const step = execution || wait || isActivityStep(item.type);
    if (!step && !overhead && item.type !== "assistant_message") continue;

    let activity = activityByTurn.get(item.providerTurnId);
    if (activity === undefined) {
      activity = { stepCount: 0, execution: [], wait: [], overhead: [], firstOutputAt: null };
      activityByTurn.set(item.providerTurnId, activity);
    }
    if (step) activity.stepCount += 1;
    if (
      item.type === "reasoning" ||
      item.type === "assistant_message" ||
      (execution && item.toolNonExecutionKind === undefined)
    ) {
      const outputStart = epochMillis(item.startedAt);
      if (outputStart !== null) {
        activity.firstOutputAt =
          activity.firstOutputAt === null
            ? outputStart
            : Math.min(activity.firstOutputAt, outputStart);
      }
    }
    if ((execution && item.toolNonExecutionKind === undefined) || wait || overhead) {
      const start = epochMillis(item.startedAt);
      const end = epochMillis(item.completedAt);
      if (start !== null && end !== null && end > start) {
        if (wait) activity.wait.push([start, end]);
        else if (overhead) activity.overhead.push([start, end]);
        else activity.execution.push([start, end]);
      }
    }
  }

  const session = emptyTotals();
  let latestTurn: StatsTotals | null = null;
  let latestAt = -Infinity;
  for (const turn of providerTurns) {
    const activity = activityByTurn.get(turn.id);
    // The legacy tokenUsage field is a context snapshot and can describe just the last model call.
    const usage = turn.turnTokenUsage;
    const hasUsage = TOKEN_FIELDS.some((key) => reportedTokens(usage?.[key]) !== null);
    const settled = turn.status !== "pending" && turn.status !== "running";
    const firstTokenLatency = turn.firstTokenLatencyMs;
    if (!hasUsage && !(settled && (activity !== undefined || firstTokenLatency !== undefined))) {
      continue;
    }

    const stats = emptyTotals();
    stats.turnCount = 1;
    stats.stepCount = activity?.stepCount ?? 0;
    for (const key of TOKEN_FIELDS) stats[key] = reportedTokens(usage?.[key]);
    if (stats.inputTokens !== null) {
      if (stats.cachedInputTokens === null) {
        stats.hasUnknownUncachedInput = true;
      } else {
        const cacheTokens = stats.cachedInputTokens + (stats.cacheCreationTokens ?? 0);
        stats.hasUnknownUncachedInput = cacheTokens > stats.inputTokens;
        stats.uncachedInputTokens = Math.max(0, stats.inputTokens - cacheTokens);
        stats.cacheRateReads = Math.min(stats.inputTokens, stats.cachedInputTokens);
        stats.cacheRateInput = stats.inputTokens;
      }
    }
    if (turn.status === "completed") {
      const start = epochMillis(turn.startedAt);
      const end = epochMillis(turn.completedAt);
      const resolvedFirstTokenLatency =
        firstTokenLatency !== undefined
          ? firstTokenLatency
          : turn.id !== truncatedBoundaryTurnId &&
              start !== null &&
              activity?.firstOutputAt != null &&
              activity.firstOutputAt >= start &&
              (end === null || activity.firstOutputAt <= end)
            ? activity.firstOutputAt - start
            : undefined;
      if (
        resolvedFirstTokenLatency !== undefined &&
        Number.isFinite(resolvedFirstTokenLatency) &&
        resolvedFirstTokenLatency >= 0 &&
        usage?.localCommand !== true
      ) {
        stats.firstTokenLatencyMs = resolvedFirstTokenLatency;
        stats.firstTokenSamples = 1;
      }
      if (start !== null && end !== null && end > start && usage?.localCommand !== true) {
        const wallMs = end - start;
        const waitMs = activity ? mergedDuration(activity.wait, start, end) : 0;
        const overhead = activity?.overhead.length
          ? [...activity.wait, ...activity.overhead]
          : (activity?.wait ?? []);
        const overheadMs =
          overhead === activity?.wait ? waitMs : mergedDuration(overhead, start, end);
        const nonModelMs = activity
          ? mergedDuration([...activity.execution, ...overhead], start, end)
          : 0;
        stats.wallMs = wallMs - overheadMs;
        stats.toolMs = nonModelMs - overheadMs;
        // Prefer provider-reported per-step decode duration (first token to step end,
        // matching deepseek-harness); fall back to model time minus provider-reported TTFT.
        const modelMs = stats.wallMs - stats.toolMs;
        const ttftMs = firstTokenLatency !== undefined ? Math.min(firstTokenLatency, modelMs) : 0;
        const reportedDecodeMs =
          turn.decodeDurationMs !== undefined &&
          Number.isFinite(turn.decodeDurationMs) &&
          turn.decodeDurationMs > 0
            ? turn.decodeDurationMs
            : null;
        const elapsedMs = reportedDecodeMs ?? modelMs - ttftMs;
        if (elapsedMs > 0 && usage?.usageStatus === "complete" && stats.outputTokens !== null) {
          stats.rateElapsedMs = elapsedMs;
          stats.rateOutputTokens = stats.outputTokens;
        }
      }
      const completedAt = end ?? start ?? -Infinity;
      if (completedAt >= latestAt) {
        latestAt = completedAt;
        latestTurn = stats;
      }
    }
    addTurn(session, stats);
  }

  return { session: summarize(session), latestTurn: latestTurn && summarize(latestTurn) };
}
