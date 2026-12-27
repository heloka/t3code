import { ProviderTurnId } from "@t3tools/contracts/baseSchemas";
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
    const session = deriveSessionStats(
      [turn("one", { turnTokenUsage: usage, firstTokenLatencyMs: 250 })],
      [
        item("one", "command_execution", 2, 4),
        item("one", "reasoning", 0, 3),
        item("one", "assistant_message", 1, 8),
      ],
    );

    expect(session).toEqual({
      turnCount: 1,
      completedTurnCount: 1,
      stepCount: 2,
      completeUsageTurnCount: 1,
      inputTokens: 1_000,
      cachedInputTokens: 400,
      cacheCreationTokens: 100,
      outputTokens: 100,
      reasoningTokens: 40,
      totalTokens: 1_100,
      uncachedInputTokens: 500,
      cacheHitRate: 40,
      cacheSamples: 1,
      invalidCacheTurnCount: 0,
      tokensPerSecond: 100 / 10,
      effectiveTokensPerSecond: 10,
      effectiveSamples: 1,
      decodeSamples: 1,
      hasEstimatedSpeed: true,
      firstTokenLatencyMs: 250,
      firstTokenSamples: 1,
      firstActivityLatencyMs: null,
      firstActivitySamples: 0,
      modelTimeMs: 8_000,
      toolTimeMs: 2_000,
      modelThinkingPercent: 80,
      toolExecutionPercent: 20,
    });
  });

  it("weights streaming speed by measured duration and cache hit rate by input", () => {
    const session = deriveSessionStats(
      [
        turn("two", {
          startedAt: time(10),
          completedAt: time(30),
          firstTokenLatencyMs: 750,
          decodeDurationMs: 4_000,
          turnTokenUsage: { ...usage, inputTokens: 500, cachedInputTokens: 50, outputTokens: 80 },
        }),
        turn("one", { turnTokenUsage: usage, firstTokenLatencyMs: 250, decodeDurationMs: 2_000 }),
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
      tokensPerSecond: 180 / 6,
      effectiveTokensPerSecond: 180 / 30,
      effectiveSamples: 2,
      decodeSamples: 2,
      hasEstimatedSpeed: false,
      toolExecutionPercent: (8 / 30) * 100,
    });
  });

  it("unions parallel execution intervals and clips them to the turn", () => {
    const session = deriveSessionStats(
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
    expect(session.modelTimeMs).toBe(3_000);
  });

  it("preserves missing usage and calculates cache rates from reported token totals", () => {
    const session = deriveSessionStats(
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
    expect(partial).toMatchObject({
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
    const session = deriveSessionStats(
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

  it("keeps tool-covered turns in the totals while excluding empty streams from speed", () => {
    const session = deriveSessionStats(
      [
        turn("one", { turnTokenUsage: usage }),
        turn("two", {
          startedAt: time(10),
          completedAt: time(20),
          turnTokenUsage: { ...usage, outputTokens: 0 },
          decodeDurationMs: 1_000,
        }),
      ],
      [item("one", "command_execution", 0, 10)],
    );
    expect(session).toMatchObject({
      outputTokens: 100,
      tokensPerSecond: null,
      modelThinkingPercent: 50,
      toolExecutionPercent: 50,
    });
  });

  it("keeps timeline estimates out of TTFT and excludes partial boundary timing", () => {
    const session = deriveSessionStats(
      [
        turn("sliced", { startedAt: time(0), completedAt: time(300), turnTokenUsage: usage }),
        turn("one", {
          startedAt: time(300),
          completedAt: time(310),
          firstTokenLatencyMs: 700,
          turnTokenUsage: usage,
        }),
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

    expect(session).toMatchObject({
      firstTokenLatencyMs: 700,
      firstTokenSamples: 1,
      firstActivityLatencyMs: 2_000,
      firstActivitySamples: 1,
      modelTimeMs: 18_000,
      tokensPerSecond: 200 / 18,
      decodeSamples: 2,
    });
  });

  it("excludes inconsistent cache readings from the hit rate", () => {
    const zeroInput = deriveSessionStats(
      [turn("one", { turnTokenUsage: { ...usage, inputTokens: 0 } })],
      [],
    );
    const smallInput = deriveSessionStats(
      [turn("one", { turnTokenUsage: { ...usage, inputTokens: 10 } })],
      [],
    );
    expect(zeroInput.cacheHitRate).toBeNull();
    expect(smallInput.cacheHitRate).toBeNull();
    expect(smallInput.uncachedInputTokens).toBeNull();
    const mixed = deriveSessionStats(
      [
        turn("good", { turnTokenUsage: usage }),
        turn("bad", { turnTokenUsage: { ...usage, cacheCreationTokens: 700 } }),
      ],
      [],
    );
    expect(mixed).toMatchObject({
      cacheHitRate: 40,
      cacheSamples: 1,
      cachedInputTokens: 400,
      cacheCreationTokens: 100,
      invalidCacheTurnCount: 1,
    });
  });

  it("excludes human waits and overhead once from model and tool time", () => {
    const session = deriveSessionStats(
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
      modelTimeMs: 25_000,
      tokensPerSecond: 4,
      modelThinkingPercent: (25 / 35) * 100,
      toolExecutionPercent: (10 / 35) * 100,
    });
  });

  it("does not deduct tools twice when they run before the first response", () => {
    const nonReasoningUsage = { ...usage, reasoningTokens: 0 };
    const session = deriveSessionStats(
      [
        turn("one", { firstTokenLatencyMs: 8_000, turnTokenUsage: nonReasoningUsage }),
        turn("two", { firstTokenLatencyMs: 12_000, turnTokenUsage: nonReasoningUsage }),
      ],
      [item("one", "command_execution", 0, 2)],
    );

    expect(session).toMatchObject({
      turnCount: 2,
      outputTokens: 200,
      tokensPerSecond: 100 / 2,
      decodeSamples: 1,
      hasEstimatedSpeed: true,
    });
  });

  it("keeps estimates out of measured speed while counting both for effective throughput", () => {
    const session = deriveSessionStats(
      [
        turn("multi-step", {
          startedAt: time(0),
          completedAt: time(20),
          firstTokenLatencyMs: 1_000,
          decodeDurationMs: 2_500,
          turnTokenUsage: { ...usage, outputTokens: 250 },
        }),
        turn("partial", {
          startedAt: null,
          completedAt: null,
          turnTokenUsage: { ...usage, usageStatus: "partial" },
          decodeDurationMs: 100,
        }),
        turn("unmeasured", {
          startedAt: time(20),
          completedAt: time(30),
          decodeDurationMs: 0,
          firstTokenLatencyMs: 500,
          turnTokenUsage: usage,
        }),
      ],
      [item("multi-step", "command_execution", 5, 10)],
    );
    expect(session).toMatchObject({
      tokensPerSecond: 250 / 2.5,
      decodeSamples: 1,
      hasEstimatedSpeed: false,
      effectiveTokensPerSecond: 350 / 30,
      effectiveSamples: 2,
      modelTimeMs: 25_000,
      toolTimeMs: 5_000,
    });
  });

  it("subtracts TTFT only for non-reasoning turns when estimating speed", () => {
    const nonReasoning = deriveSessionStats(
      [
        turn("one", {
          firstTokenLatencyMs: 2_000,
          turnTokenUsage: { ...usage, reasoningTokens: 0 },
        }),
      ],
      [item("one", "command_execution", 0, 2)],
    );
    const reasoning = deriveSessionStats(
      [turn("two", { firstTokenLatencyMs: 2_000, turnTokenUsage: usage })],
      [item("two", "command_execution", 0, 2)],
    );
    expect(nonReasoning.tokensPerSecond).toBe(100 / 8);
    expect(reasoning.tokensPerSecond).toBe(100 / 8);
  });

  it("counts in-flight model work and excludes local commands from model statistics", () => {
    const session = deriveSessionStats(
      [
        turn("active", { status: "running", completedAt: null, turnTokenUsage: usage }),
        turn("interrupted", { status: "interrupted" }),
        turn("local-command", {
          firstTokenLatencyMs: 0,
          turnTokenUsage: { ...usage, localCommand: true },
        }),
      ],
      [item("interrupted", "command_execution", 0, 5)],
    );
    expect(session).toMatchObject({ turnCount: 2, stepCount: 1, tokensPerSecond: null });
  });
});
