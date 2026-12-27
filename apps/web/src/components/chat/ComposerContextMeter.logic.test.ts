import type { ThreadStructure } from "@t3tools/client-runtime/state/models";
import { MessageId, ProviderThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { deriveContextWindowBreakdown, estimateTextTokens } from "./ComposerContextMeter.logic";

type VisibleItem = OrchestrationV2ProjectedTurnItem;
type Message = ThreadStructure["messages"][number];

const PT_ACTIVE = ProviderThreadId.make("pt-active");
const PT_OLD = ProviderThreadId.make("pt-old");

function visible(item: Record<string, unknown>): VisibleItem {
  return { item } as unknown as VisibleItem;
}

function message(id: string, role: "user" | "assistant", text: string): Message {
  return { id: MessageId.make(id), role, text } as unknown as Message;
}

describe("ComposerContextMeter.logic", () => {
  it("estimates CJK and Latin text tokens", () => {
    expect(estimateTextTokens("")).toBe(0);
    expect(estimateTextTokens("hello world")).toBeGreaterThan(0);
    // CJK characters encode to more tokens per character than ASCII.
    expect(estimateTextTokens("这是一段中文上下文")).toBeGreaterThan(
      estimateTextTokens("123456789"),
    );
  });

  it("attributes visible context after compaction and preserves the reported total", () => {
    const oldUserId = MessageId.make("m-old");
    const userId = MessageId.make("m-1");
    const assistantId = MessageId.make("m-2");

    const breakdown = deriveContextWindowBreakdown(
      { usedTokens: 50_000, maxTokens: 200_000 },
      {
        activeProviderThreadId: PT_ACTIVE,
        messages: [
          message(oldUserId, "user", "x".repeat(40_000)),
          message(userId, "user", "a".repeat(3_800)), // ~1,000 tokens
          message(assistantId, "assistant", "b".repeat(7_600)), // ~2,000 tokens
        ],
        visibleTurnItems: [
          visible({
            type: "user_message",
            providerThreadId: PT_ACTIVE,
            messageId: oldUserId,
            text: "x".repeat(40_000),
            attachments: [],
          }),
          visible({
            type: "compaction",
            providerThreadId: PT_ACTIVE,
            status: "completed",
            summary: "c".repeat(3_800), // ~1,000 tokens
          }),
          visible({
            type: "user_message",
            providerThreadId: PT_ACTIVE,
            messageId: userId,
            text: "",
            textOmitted: true,
            attachments: [],
          }),
          visible({
            type: "command_execution",
            providerThreadId: PT_ACTIVE,
            input: "git status",
            output: "d".repeat(38_000), // ~10,000 tokens
          }),
          visible({
            type: "assistant_message",
            providerThreadId: PT_ACTIVE,
            messageId: assistantId,
            textOmitted: true,
            streaming: false,
          }),
          // Retired provider thread item should be ignored.
          visible({
            type: "command_execution",
            providerThreadId: PT_OLD,
            input: "old",
            output: "z".repeat(40_000),
          }),
        ],
      },
    );

    expect(breakdown).not.toBeNull();
    const byCategory = new Map(breakdown!.segments.map((segment) => [segment.category, segment]));
    expect(byCategory.get("user")?.tokens).toBe(1_000);
    expect(byCategory.get("assistant")?.tokens).toBe(2_000);
    expect(byCategory.get("summaries")?.tokens).toBe(1_000);
    expect(byCategory.get("tool_calls")?.tokens).toBe(3);
    expect(byCategory.get("tool_results")?.tokens).toBe(10_000);
    expect(byCategory.get("unattributed")?.tokens).toBe(35_997);
    const total = breakdown!.segments.reduce((sum, segment) => sum + segment.tokens, 0);
    expect(total).toBe(50_000);
  });

  it("scales visible estimates proportionally when raw estimate exceeds reported usedTokens", () => {
    const userId = MessageId.make("m-1");
    const breakdown = deriveContextWindowBreakdown(
      { usedTokens: 1_000, maxTokens: 10_000 },
      {
        messages: [message(userId, "user", "a".repeat(38_000))],
        visibleTurnItems: [
          visible({
            type: "user_message",
            messageId: userId,
            text: "a".repeat(38_000),
            attachments: [],
          }),
          visible({
            type: "command_execution",
            input: "",
            output: "b".repeat(38_000),
          }),
        ],
      },
    );

    expect(breakdown).not.toBeNull();
    expect(breakdown!.scaled).toBe(true);
    expect(breakdown!.segments.map((segment) => segment.category)).toEqual([
      "user",
      "tool_results",
    ]);
    expect(breakdown!.segments.reduce((sum, segment) => sum + segment.tokens, 0)).toBe(1_000);
  });

  it("keeps visible calls separate when wire compaction omits output and counts visible references", () => {
    const userId = MessageId.make("m-1");
    const breakdown = deriveContextWindowBreakdown(
      { usedTokens: 200_000, maxTokens: 1_000_000 },
      {
        messages: [message(userId, "user", "a".repeat(3_800))],
        visibleTurnItems: [
          visible({
            type: "user_message",
            messageId: userId,
            text: "a".repeat(3_800),
            attachments: [{ type: "image" }],
            context: { records: [{ kind: "image" }, { kind: "thread" }, { kind: "thread" }] },
          }),
          visible({
            type: "dynamic_tool",
            toolName: "read_file",
            input: { path: "big.ts" },
            output: "a preview supplied by the wire projection",
            outputOmitted: true,
          }),
        ],
      },
    );

    expect(breakdown).not.toBeNull();
    expect(breakdown!.segments.map((segment) => [segment.category, segment.tokens])).toEqual([
      ["user", 1_000],
      ["tool_calls", 6],
      ["unattributed", 198_994],
    ]);
    expect(breakdown!.omittedToolBodies).toBe(1);
    expect(breakdown!.attachmentCount).toBe(1);
    expect([...breakdown!.references]).toEqual([
      ["image", 1],
      ["thread", 2],
    ]);
  });

  it("excludes new input and compaction after the last usage report", () => {
    const summary = deriveContextWindowBreakdown(
      { usedTokens: 1_500, maxTokens: null, updatedAt: "2026-01-01T00:00:00Z" },
      {
        messages: [],
        hasMoreHistory: true,
        visibleTurnItems: [
          visible({ type: "user_message", text: "a".repeat(3_800), attachments: [] }),
          visible({
            type: "compaction",
            status: "completed",
            startedAt: DateTime.makeUnsafe("2026-01-01T00:00:01Z"),
            completedAt: DateTime.makeUnsafe("2026-01-01T00:00:02Z"),
            summary: "Later summary",
          }),
          visible({
            type: "user_message",
            startedAt: DateTime.makeUnsafe("2026-01-01T00:00:03Z"),
            text: "Later prompt",
            attachments: [],
          }),
        ],
      },
    );
    expect(summary?.hasMoreHistory).toBe(true);
    expect(summary?.segments.map(({ category, tokens }) => [category, tokens])).toEqual([
      ["user", 1_000],
      ["unattributed", 500],
    ]);
  });

  it("keeps usage unattributed when no visible items account for it", () => {
    expect(
      deriveContextWindowBreakdown(
        { usedTokens: 0, maxTokens: 100_000 },
        { messages: [], visibleTurnItems: [] },
      ),
    ).toBeNull();
    expect(
      deriveContextWindowBreakdown(
        { usedTokens: 10_000, maxTokens: 100_000 },
        { messages: [], visibleTurnItems: [] },
      ),
    ).toMatchObject({ segments: [{ category: "unattributed", tokens: 10_000 }] });
  });
});
