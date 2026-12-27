import { assert, describe, expect, it } from "@effect/vitest";
import { ProviderSessionId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as AdapterHarness from "@t3tools/provider-testing/adapterHarness";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";

import {
  FAKE_SESSION_FILE,
  PI_INSTANCE_ID,
  makeFakePi,
  makeFakePiAdapter,
} from "./fakePi.testkit.ts";

const layerTest = AdapterHarness.testLayer();
const THREAD_ID = ThreadId.make("thread-pi-timing-test");
const SESSION_ID = ProviderSessionId.make("provider-session-pi-timing-test");

describe("PiTurnTiming", () => {
  it.effect.each([
    {
      name: "reasoning only",
      messages: [{ reasoning: 7 }],
      expected: { reasoningTokens: 7, outputTokens: 7 },
    },
    {
      name: "mixed reasoning and output",
      messages: [{ reasoning: 7 }, { input: 2, output: 3 }],
      expected: { reasoningTokens: 7, inputTokens: 2, outputTokens: 10 },
    },
    {
      name: "cache without uncached input",
      messages: [{ cacheRead: 8, cacheWrite: 2 }],
      expected: { inputTokens: 10, cachedInputTokens: 8, cacheCreationTokens: 2 },
    },
    {
      name: "mixed input and cache",
      messages: [
        { input: 2, output: 3 },
        { cacheRead: 8, output: 5 },
      ],
      expected: { inputTokens: 10, cachedInputTokens: 8, outputTokens: 8 },
    },
    { name: "total only after details", messages: [{ totalTokens: 44 }], expected: {} },
  ])("preserves partial counters for $name", ({ messages, expected }) =>
    Effect.gen(function* () {
      const fake = yield* makeFakePi();
      const adapter = yield* makeFakePiAdapter(fake);
      const harness = yield* AdapterHarness.open(adapter, {
        threadId: THREAD_ID,
        providerSessionId: SESSION_ID,
        modelSelection: { instanceId: PI_INSTANCE_ID, model: "default" },
        runtimePolicy: { runtimeMode: "full-access", interactionMode: "default", cwd: null },
        backgroundCompaction: Effect.succeed(false),
      });
      fake.queueState({
        sessionFile: FAKE_SESSION_FILE,
        model: { provider: "anthropic", id: "large", contextWindow: 1_000_000 },
      });
      const thread = yield* harness.ensureThread();
      yield* thread.startTurn("Hello pi");
      yield* fake.takeRequest("prompt");
      fake.queueStats({ contextUsage: { tokens: 44, contextWindow: 1_000_000 } });
      yield* fake.emit({ type: "response", command: "prompt", success: true });
      yield* fake.emit({ type: "agent_start" });
      for (const usage of messages) {
        yield* fake.emit({ type: "message_start", message: { role: "assistant" } });
        if ("totalTokens" in usage) {
          yield* fake.emit({
            type: "message_update",
            usage: { input: 30, cacheRead: 10, output: 3, totalTokens: 43 },
            assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: "ok" },
          });
        }
        yield* fake.emit({ type: "message_end", message: { role: "assistant", usage } });
      }
      yield* fake.emit({ type: "agent_settled" });
      const turn = (yield* harness.awaitEventOf(
        "provider_turn.updated",
        (event) => event.providerTurn.status === "completed",
      )).providerTurn;
      expect(turn.turnTokenUsage).toEqual({
        usageScope: "main_agent",
        usageStatus: Object.keys(expected).length ? "partial" : "unavailable",
        hasSubagents: false,
        ...expected,
      });
      if (!Object.keys(expected).length)
        assert.deepInclude(turn.tokenUsage, {
          inputTokens: 40,
          cachedInputTokens: 10,
          outputTokens: 3,
        });
    }).pipe(Effect.scoped, Effect.provide(layerTest)),
  );
  it.effect.each(["complete", "mixed", "partial", "unavailable"] as const)(
    "records TTFT, multi-step duration and %s usage without final totalTokens",
    (scenario) =>
      Effect.gen(function* () {
        const fake = yield* makeFakePi();
        const adapter = yield* makeFakePiAdapter(fake);
        const harness = yield* AdapterHarness.open(adapter, {
          threadId: THREAD_ID,
          providerSessionId: SESSION_ID,
          modelSelection: { instanceId: PI_INSTANCE_ID, model: "default" },
          runtimePolicy: { runtimeMode: "full-access", interactionMode: "default", cwd: null },
          backgroundCompaction: Effect.succeed(false),
        });
        fake.queueState({
          sessionFile: FAKE_SESSION_FILE,
          model: { provider: "anthropic", id: "large", contextWindow: 1_000_000 },
        });
        const thread = yield* harness.ensureThread();

        yield* thread.startTurn("Hello pi");
        yield* fake.takeRequest("prompt");
        const fullFirst = scenario === "complete" || scenario === "mixed";
        const usage = { input: 6, cacheRead: 40_101, cacheWrite: 10_561, output: 123 };
        fake.queueStats({
          tokens: {
            input: 1_206,
            cacheRead: 90_202,
            cacheWrite: 60_622,
            output: 250,
            total: 152_280,
          },
          contextUsage: { tokens: 50_813, contextWindow: 1_000_000 },
        });
        yield* fake.emit({ type: "response", command: "prompt", success: true });
        yield* fake.emit({ type: "agent_start" });
        yield* fake.emit({ type: "message_start", message: { role: "assistant" } });
        yield* TestClock.adjust(Duration.millis(250));
        yield* fake.emit({
          type: "message_update",
          usage: { ...usage, totalTokens: 50_791 },
          assistantMessageEvent: { type: "thinking_delta", contentIndex: 0, delta: "plan" },
        });
        yield* TestClock.adjust(Duration.millis(400));
        yield* fake.emit({
          type: "message_end",
          message: {
            role: "assistant",
            usage: fullFirst ? { ...usage, reasoning: 20 } : {},
            stopReason: "toolUse",
          },
        });
        yield* fake.emit({
          type: "tool_execution_start",
          toolCallId: "read-config",
          toolName: "read",
          args: { path: "config.json" },
        });
        yield* TestClock.adjust(Duration.millis(100));
        yield* fake.emit({
          type: "tool_execution_end",
          toolCallId: "read-config",
          toolName: "read",
          result: { content: [{ type: "text", text: "{}" }] },
        });

        const nextUsage =
          scenario === "unavailable"
            ? {}
            : {
                input: 4,
                cacheRead: 6,
                cacheWrite: 2,
                ...(scenario === "complete" ? { output: 10, reasoning: 3 } : {}),
              };
        yield* fake.emit({ type: "message_start", message: { role: "assistant" } });
        yield* TestClock.adjust(Duration.millis(300));
        yield* fake.emit({
          type: "message_update",
          usage: { totalTokens: 0 },
          assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: "done" },
        });
        yield* TestClock.adjust(Duration.millis(600));
        yield* fake.emit({
          type: "message_end",
          message: { role: "assistant", usage: nextUsage },
        });
        yield* fake.emit({ type: "agent_settled" });

        const completed = (yield* harness.awaitEventOf(
          "provider_turn.updated",
          (e) => e.providerTurn.status === "completed",
        )).providerTurn;
        if (scenario !== "unavailable")
          assert.deepInclude(completed.tokenUsage, {
            inputTokens: 12,
            cachedInputTokens: 6,
            ...(scenario === "complete" ? { outputTokens: 10, reasoningOutputTokens: 3 } : {}),
          });
        expect(completed.turnTokenUsage).toEqual({
          usageScope: "main_agent",
          usageStatus: scenario === "mixed" ? "partial" : scenario,
          hasSubagents: false,
          ...(scenario !== "unavailable"
            ? {
                inputTokens: fullFirst ? 50_680 : 12,
                cachedInputTokens: fullFirst ? 40_107 : 6,
                cacheCreationTokens: fullFirst ? 10_563 : 2,
              }
            : {}),
          ...(fullFirst
            ? {
                outputTokens: scenario === "complete" ? 133 : 123,
                reasoningTokens: scenario === "complete" ? 23 : 20,
              }
            : {}),
        });
        assert.equal(completed.firstTokenLatencyMs, 250);
        assert.equal(completed.decodeDurationMs, 1_000);
      }).pipe(Effect.scoped, Effect.provide(layerTest)),
  );
});
