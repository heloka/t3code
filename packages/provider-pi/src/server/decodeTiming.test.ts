import { assert, describe, it } from "@effect/vitest";
import { ProviderSessionId, ThreadId } from "@t3tools/contracts";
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
  it.effect("records TTFT, multi-step decode duration, and reasoning tokens", () =>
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
        message: { role: "assistant", usage: { ...usage, reasoning: 20 }, stopReason: "toolUse" },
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

      const nextUsage = { input: 4, cacheRead: 6, cacheWrite: 2, output: 10, reasoning: 3 };
      yield* fake.emit({ type: "message_start", message: { role: "assistant" } });
      yield* TestClock.adjust(Duration.millis(300));
      yield* fake.emit({
        type: "message_update",
        usage: { ...nextUsage, totalTokens: 50_813 },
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
      assert.deepInclude(completed.tokenUsage, {
        inputTokens: 12,
        cachedInputTokens: 6,
        outputTokens: 10,
        reasoningOutputTokens: 3,
      });
      assert.deepEqual(completed.turnTokenUsage, {
        usageScope: "main_agent",
        usageStatus: "complete",
        hasSubagents: false,
        inputTokens: 50_680,
        cachedInputTokens: 40_107,
        cacheCreationTokens: 10_563,
        outputTokens: 133,
        reasoningTokens: 23,
      });
      assert.equal(completed.firstTokenLatencyMs, 250);
      assert.equal(completed.decodeDurationMs, 1_000);
    }).pipe(Effect.scoped, Effect.provide(layerTest)),
  );
});
