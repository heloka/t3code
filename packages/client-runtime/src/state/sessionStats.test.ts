import { ProviderTurnId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { deriveSessionStats } from "./sessionStats.ts";

type Turn = Parameters<typeof deriveSessionStats>[0][number];
type Item = Parameters<typeof deriveSessionStats>[1][number];

function time(seconds: number) {
  return DateTime.makeUnsafe(seconds * 1_000);
}

function turn(id: string, overrides: Partial<Turn> = {}): Turn {
  return {
    id: ProviderTurnId.make(id),
    status: "completed",
    startedAt: time(0),
    completedAt: time(10),
    ...overrides,
  };
}

function item(id: string, type: Item["type"], start?: number, end?: number): Item {
  return {
    providerTurnId: ProviderTurnId.make(id),
    type,
    startedAt: start === undefined ? null : time(start),
    completedAt: end === undefined ? null : time(end),
  };
}

const usage = {
  usageScope: "main_agent",
  usageStatus: "complete",
  hasSubagents: false,
  inputTokens: 1_000,
  cachedInputTokens: 400,
  cacheCreationTokens: 100,
  outputTokens: 100,
  reasoningTokens: 40,
} satisfies Turn["turnTokenUsage"];

describe("deriveSessionStats", () => {
  it("summarizes one completed turn without counting cached or reasoning tokens twice", () => {
    const { session, latestTurn } = deriveSessionStats(
      [turn("one", { turnTokenUsage: usage, firstTokenLatencyMs: 250 })],
      [
        item("one", "command_execution", 2, 4),
        item("one", "reasoning", 0, 3),
        item("one", "assistant_message", 1, 8),
      ],
    );

    expect(session).toEqual({
      turnCount: 1,
      stepCount: 2,
      inputTokens: 1_000,
      cachedInputTokens: 400,
      cacheCreationTokens: 100,
      outputTokens: 100,
      reasoningTokens: 40,
      totalTokens: 1_100,
      uncachedInputTokens: 500,
      cacheHitRate: 40,
      tokensPerSecond: 100 / 7.75,
      firstTokenLatencyMs: 250,
      modelTimeMs: 8_000,
      toolTimeMs: 2_000,
      modelThinkingPercent: 80,
      toolExecutionPercent: 20,
    });
    expect(latestTurn).toEqual(session);
  });

  it("weights cumulative speed and cache hit rate and uses completion order for comparisons", () => {
    const { session, latestTurn } = deriveSessionStats(
      [
        turn("two", {
          startedAt: time(10),
          completedAt: time(30),
          firstTokenLatencyMs: 750,
          turnTokenUsage: { ...usage, inputTokens: 500, cachedInputTokens: 50, outputTokens: 80 },
        }),
        turn("one", { turnTokenUsage: usage, firstTokenLatencyMs: 250 }),
        turn("active", { status: "running", startedAt: time(30), completedAt: null }),
        turn("empty"),
      ],
      [
        item("active", "command_execution", 30),
        item("two", "subagent", 10, 14),
        item("one", "web_search", 1, 3),
        item("one", "dynamic_tool", 3, 5),
        item("unknown", "file_search", 2, 9),
      ],
    );

    expect(session).toMatchObject({
      turnCount: 2,
      stepCount: 3,
      totalTokens: 1_680,
      cacheHitRate: 30,
      firstTokenLatencyMs: 500,
      tokensPerSecond: 180 / 21,
      toolExecutionPercent: (8 / 30) * 100,
    });
    expect(latestTurn).toMatchObject({
      turnCount: 1,
      stepCount: 1,
      totalTokens: 580,
      cacheHitRate: 10,
      firstTokenLatencyMs: 750,
      tokensPerSecond: 80 / 15.25,
      toolExecutionPercent: 20,
    });
  });

  it("unions parallel execution intervals and clips them to the turn", () => {
    const { session } = deriveSessionStats(
      [turn("one", { turnTokenUsage: usage })],
      [
        item("one", "command_execution", 7, 14),
        item("one", "dynamic_tool", 1, 4),
        item("one", "file_change", -5, 3),
        item("one", "file_search", 2, 3),
        item("one", "web_search", 12, 13),
        item("one", "subagent", 8),
        { ...item("one", "dynamic_tool", 0, 10), toolNonExecutionKind: "declined" },
      ],
    );

    expect(session).toMatchObject({
      stepCount: 7,
      toolExecutionPercent: 70,
      modelThinkingPercent: 30,
    });
    expect(session.tokensPerSecond).toBe(100 / 3);
  });

  it("preserves missing usage and calculates cache rates from reported token totals", () => {
    const { session, latestTurn } = deriveSessionStats(
      [
        turn("measured", { turnTokenUsage: { ...usage, cachedInputTokens: 420 } }),
        turn("no-cache", {
          startedAt: time(10),
          completedAt: time(20),
          turnTokenUsage: {
            usageScope: "main_agent",
            usageStatus: "partial",
            hasSubagents: false,
            inputTokens: 50,
            outputTokens: 900,
          },
        }),
        turn("no-usage", { startedAt: time(20), completedAt: time(30) }),
      ],
      [item("no-usage", "assistant_message")],
    );

    expect(session).toMatchObject({
      turnCount: 3,
      inputTokens: 1_050,
      cachedInputTokens: 420,
      outputTokens: 1_000,
      uncachedInputTokens: null,
      cacheHitRate: 42,
      tokensPerSecond: 10,
    });
    expect(latestTurn).toMatchObject({
      turnCount: 1,
      outputTokens: null,
      totalTokens: null,
      cachedInputTokens: null,
      cacheHitRate: null,
      tokensPerSecond: null,
      firstTokenLatencyMs: null,
    });

    const partial = deriveSessionStats(
      [
        turn("partial", {
          turnTokenUsage: {
            usageScope: "main_agent",
            usageStatus: "partial",
            hasSubagents: false,
            inputTokens: 125,
          },
        }),
      ],
      [],
    );
    expect(partial.session).toMatchObject({
      totalTokens: 125,
      outputTokens: null,
      cachedInputTokens: null,
      cacheCreationTokens: null,
      reasoningTokens: null,
      cacheHitRate: null,
      tokensPerSecond: null,
    });
  });

  it.each([0, -1, null])("omits timing for a null or nonpositive wall duration (%s)", (seconds) => {
    const { session } = deriveSessionStats(
      [
        turn("one", {
          completedAt: seconds === null ? null : time(seconds),
          turnTokenUsage: usage,
        }),
      ],
      [item("one", "command_execution", 0, 1)],
    );
    expect(session).toMatchObject({
      totalTokens: 1_100,
      tokensPerSecond: null,
      modelThinkingPercent: null,
      toolExecutionPercent: null,
    });
  });

  it("includes fully tool-covered turns and reported zero output in the effective rate", () => {
    const { session, latestTurn } = deriveSessionStats(
      [
        turn("one", { turnTokenUsage: usage }),
        turn("two", {
          startedAt: time(10),
          completedAt: time(20),
          turnTokenUsage: { ...usage, outputTokens: 0 },
        }),
      ],
      [item("two", "command_execution", 8, 25)],
    );
    expect(latestTurn).toMatchObject({
      tokensPerSecond: null,
      modelThinkingPercent: 0,
      toolExecutionPercent: 100,
    });
    expect(session).toMatchObject({
      outputTokens: 100,
      tokensPerSecond: 10,
      modelThinkingPercent: 50,
      toolExecutionPercent: 50,
    });
  });

  it("falls back to the earliest streamed reasoning, reply, or tool call and skips paginated boundary turns", () => {
    const { session, latestTurn } = deriveSessionStats(
      [
        turn("sliced", { startedAt: time(0), completedAt: time(300), turnTokenUsage: usage }),
        turn("one", { startedAt: time(300), completedAt: time(310), turnTokenUsage: usage }),
        turn("two", { startedAt: time(310), completedAt: time(320), turnTokenUsage: usage }),
      ],
      [
        // Simulates a turn sliced mid-way by history pagination: only a late reasoning item is loaded.
        item("sliced", "reasoning", 260, 290),
        item("one", "reasoning", 301, 302),
        item("one", "assistant_message", 303, 309),
        // Simulates a tool-first turn where command_execution arrives before reasoning.
        item("two", "command_execution", 312, 314),
        item("two", "reasoning", 315, 316),
      ],
      { hasMoreHistory: true },
    );

    expect(session.firstTokenLatencyMs).toBe(1_500);
    expect(latestTurn?.firstTokenLatencyMs).toBe(2_000);
  });

  it("requires positive input and clamps anomalous cache readings", () => {
    const zeroInput = deriveSessionStats(
      [turn("one", { turnTokenUsage: { ...usage, inputTokens: 0 } })],
      [],
    );
    const smallInput = deriveSessionStats(
      [turn("one", { turnTokenUsage: { ...usage, inputTokens: 10 } })],
      [],
    );
    expect(zeroInput.session.cacheHitRate).toBeNull();
    expect(smallInput.session.cacheHitRate).toBe(100);
  });

  it("deducts only explicit human waits from the effective rate, including overlapping waits once", () => {
    const { session } = deriveSessionStats(
      [turn("one", { startedAt: time(0), completedAt: time(100), turnTokenUsage: usage })],
      [
        item("one", "approval_request", 10, 40),
        item("one", "dynamic_tool", 50, 80),
        item("one", "user_input_request", 50, 80),
        item("one", "secret_request", 60, 70),
        item("one", "command_execution", 80, 90),
        item("one", "compaction", 90, 95),
      ],
    );

    expect(session).toMatchObject({
      stepCount: 6,
      tokensPerSecond: 4,
      modelThinkingPercent: (25 / 35) * 100,
      toolExecutionPercent: (10 / 35) * 100,
    });
  });

  it("includes multi-minute slow turns in the time-weighted effective rate", () => {
    const { session, latestTurn } = deriveSessionStats(
      [
        turn("normal", { startedAt: time(0), completedAt: time(10), turnTokenUsage: usage }),
        turn("stalled", {
          startedAt: time(10),
          completedAt: time(2_410),
          turnTokenUsage: { ...usage, outputTokens: 500 },
        }),
      ],
      [item("normal", "command_execution", 0, 2)],
    );

    expect(latestTurn).toMatchObject({
      turnCount: 1,
      outputTokens: 500,
      tokensPerSecond: 500 / 2_400,
      modelThinkingPercent: 100,
      toolExecutionPercent: 0,
    });
    expect(session).toMatchObject({
      turnCount: 2,
      outputTokens: 600,
      tokensPerSecond: 600 / 2_408,
      modelThinkingPercent: 100 - (2 / 2_410) * 100,
      toolExecutionPercent: (2 / 2_410) * 100,
    });
  });

  it("prefers provider-reported per-step decodeDurationMs over model time minus TTFT", () => {
    const { session, latestTurn } = deriveSessionStats(
      [
        turn("multi-step", {
          startedAt: time(0),
          completedAt: time(20),
          firstTokenLatencyMs: 1_000,
          decodeDurationMs: 2_500,
          turnTokenUsage: { ...usage, outputTokens: 250 },
        }),
      ],
      [item("multi-step", "command_execution", 5, 10)],
    );
    expect(session).toMatchObject({
      tokensPerSecond: 100,
      modelTimeMs: 15_000,
      toolTimeMs: 5_000,
    });
    expect(latestTurn?.tokensPerSecond).toBe(100);
  });

  it("counts reported active or interrupted work without using it as a completed comparison or rate", () => {
    const { session, latestTurn } = deriveSessionStats(
      [
        turn("active", { status: "running", completedAt: null, turnTokenUsage: usage }),
        turn("interrupted", { status: "interrupted" }),
      ],
      [item("interrupted", "command_execution", 0, 5)],
    );
    expect(session).toMatchObject({ turnCount: 2, stepCount: 1, tokensPerSecond: null });
    expect(latestTurn).toBeNull();
  });
});
