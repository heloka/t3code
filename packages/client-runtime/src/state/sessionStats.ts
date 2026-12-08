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
  "id" | "status" | "startedAt" | "completedAt" | "turnTokenUsage" | "firstTokenLatencyMs"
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
  rateModelMs: number;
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
    rateModelMs: 0,
    rateOutputTokens: 0,
  };
}

function summarize(totals: StatsTotals): SessionStats {
  const {
    wallMs,
    toolMs,
    rateModelMs,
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
    tokensPerSecond: rateModelMs > 0 ? rateOutputTokens / (rateModelMs / 1_000) : null,
    firstTokenLatencyMs: firstTokenSamples > 0 ? firstTokenLatencyMs / firstTokenSamples : null,
    modelTimeMs: wallMs > 0 ? wallMs - toolMs : null,
    toolTimeMs: wallMs > 0 ? toolMs : null,
    modelThinkingPercent: toolExecutionPercent === null ? null : 100 - toolExecutionPercent,
    toolExecutionPercent,
  };
}

const STALLED_MODEL_WINDOW_MS = 5 * 60_000;
const MIN_ACTIVE_TOKENS_PER_SECOND = 2;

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

function isNonActiveOverhead(type: StatsItem["type"]): boolean {
  return (
    type === "approval_request" ||
    type === "user_input_request" ||
    type === "secret_request" ||
    type === "link_request" ||
    type === "feedback_request" ||
    type === "handoff_request" ||
    type === "compaction" ||
    type === "handoff"
  );
}

function isActivityStep(type: StatsItem["type"]): boolean {
  return (
    type === "reasoning" ||
    type === "proposed_plan" ||
    type === "todo_list" ||
    type === "approval_request" ||
    type === "user_input_request" ||
    type === "secret_request" ||
    type === "link_request" ||
    type === "feedback_request" ||
    type === "handoff_request" ||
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

function isStalledTurn(modelMs: number, outputTokens: number | null): boolean {
  // Multi-minute gaps with < 2 tok/s indicate host sleep or reconnect stalls, not model speed.
  return (
    outputTokens !== null &&
    modelMs >= STALLED_MODEL_WINDOW_MS &&
    outputTokens * 1_000 < modelMs * MIN_ACTIVE_TOKENS_PER_SECOND
  );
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
  totals.rateModelMs += turn.rateModelMs;
  totals.rateOutputTokens += turn.rateOutputTokens;
}

function reportedTokens(tokens: number | undefined): number | null {
  return tokens !== undefined && Number.isFinite(tokens) && tokens >= 0 ? tokens : null;
}

export function deriveSessionStats(
  providerTurns: readonly StatsTurn[],
  turnItems: readonly StatsItem[],
): { readonly session: SessionStats; readonly latestTurn: SessionStats | null } {
  const activityByTurn = new Map<StatsTurn["id"], TurnActivity>();
  for (const item of turnItems) {
    if (item.providerTurnId === null) continue;
    const execution = isExecution(item.type);
    const wait = isNonActiveOverhead(item.type);
    const step = execution || isActivityStep(item.type);
    if (!step && !wait && item.type !== "assistant_message") continue;

    let activity = activityByTurn.get(item.providerTurnId);
    if (activity === undefined) {
      activity = { stepCount: 0, execution: [], wait: [] };
      activityByTurn.set(item.providerTurnId, activity);
    }
    if (step) activity.stepCount += 1;
    if ((execution && item.toolNonExecutionKind === undefined) || wait) {
      const start = epochMillis(item.startedAt);
      const end = epochMillis(item.completedAt);
      if (start !== null && end !== null && end > start) {
        if (wait) activity.wait.push([start, end]);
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
      if (
        firstTokenLatency !== undefined &&
        Number.isFinite(firstTokenLatency) &&
        firstTokenLatency >= 0 &&
        usage?.localCommand !== true
      ) {
        stats.firstTokenLatencyMs = firstTokenLatency;
        stats.firstTokenSamples = 1;
      }
      if (start !== null && end !== null && end > start && usage?.localCommand !== true) {
        const wallMs = end - start;
        const waitMs = activity ? mergedDuration(activity.wait, start, end) : 0;
        const nonModelMs = activity
          ? mergedDuration([...activity.execution, ...activity.wait], start, end)
          : 0;
        const activeMs = wallMs - waitMs;
        const toolMs = nonModelMs - waitMs;
        const modelMs = wallMs - nonModelMs;
        if (!isStalledTurn(modelMs, stats.outputTokens)) {
          stats.wallMs = activeMs;
          stats.toolMs = toolMs;
          if (modelMs > 0 && stats.outputTokens !== null && stats.outputTokens > 0) {
            stats.rateModelMs = modelMs;
            stats.rateOutputTokens = stats.outputTokens;
          }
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
