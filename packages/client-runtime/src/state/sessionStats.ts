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
  "id" | "status" | "startedAt" | "completedAt" | "turnTokenUsage"
>;
type StatsItem = Pick<
  OrchestrationV2TurnItem,
  "type" | "providerTurnId" | "startedAt" | "completedAt" | "toolNonExecutionKind"
>;

export type SessionStats = Readonly<Record<TokenField, number | null>> & {
  readonly turnCount: number;
  readonly stepCount: number;
  readonly totalTokens: number | null;
  readonly cacheHitRate: number | null;
  readonly tokensPerSecond: number | null;
  readonly modelThinkingPercent: number | null;
  readonly toolExecutionPercent: number | null;
};

type StatsTotals = Record<TokenField, number | null> & {
  turnCount: number;
  stepCount: number;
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
    wallMs: 0,
    toolMs: 0,
    rateModelMs: 0,
    rateOutputTokens: 0,
  };
}

function summarize(totals: StatsTotals): SessionStats {
  const { wallMs, toolMs, rateModelMs, rateOutputTokens, ...stats } = totals;
  const toolExecutionPercent = wallMs > 0 ? (toolMs / wallMs) * 100 : null;
  return {
    ...stats,
    totalTokens:
      stats.inputTokens === null && stats.outputTokens === null
        ? null
        : (stats.inputTokens ?? 0) + (stats.outputTokens ?? 0),
    cacheHitRate:
      stats.inputTokens !== null && stats.inputTokens > 0 && stats.cachedInputTokens !== null
        ? Math.min(100, (stats.cachedInputTokens / stats.inputTokens) * 100)
        : null,
    tokensPerSecond: rateModelMs > 0 ? rateOutputTokens / (rateModelMs / 1_000) : null,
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

function isActivityStep(type: StatsItem["type"]): boolean {
  return (
    type === "reasoning" ||
    type === "proposed_plan" ||
    type === "todo_list" ||
    type === "approval_request" ||
    type === "user_input_request" ||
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
};

function executionDuration(intervals: Interval[], start: number, end: number): number {
  if (intervals.length === 0) return 0;
  intervals.sort(([a], [b]) => a - b);
  let duration = 0;
  let coveredUntil = start;
  for (const [from, to] of intervals) {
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
    const step = execution || isActivityStep(item.type);
    if (!step && item.type !== "assistant_message") continue;

    let activity = activityByTurn.get(item.providerTurnId);
    if (activity === undefined) {
      activity = { stepCount: 0, execution: [] };
      activityByTurn.set(item.providerTurnId, activity);
    }
    if (step) activity.stepCount += 1;
    if (execution && item.toolNonExecutionKind === undefined) {
      const start = epochMillis(item.startedAt);
      const end = epochMillis(item.completedAt);
      if (start !== null && end !== null && end > start) activity.execution.push([start, end]);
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
    if (!hasUsage && !(settled && activity !== undefined)) continue;

    const stats = emptyTotals();
    stats.turnCount = 1;
    stats.stepCount = activity?.stepCount ?? 0;
    for (const key of TOKEN_FIELDS) stats[key] = reportedTokens(usage?.[key]);
    if (turn.status === "completed") {
      const start = epochMillis(turn.startedAt);
      const end = epochMillis(turn.completedAt);
      if (start !== null && end !== null && end > start && usage?.localCommand !== true) {
        stats.wallMs = end - start;
        stats.toolMs = activity ? executionDuration(activity.execution, start, end) : 0;
        const modelMs = stats.wallMs - stats.toolMs;
        if (modelMs > 0 && stats.outputTokens !== null && stats.outputTokens > 0) {
          stats.rateModelMs = modelMs;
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
