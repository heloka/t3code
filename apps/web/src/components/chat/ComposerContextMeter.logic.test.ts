import type { ThreadStructure } from "@t3tools/client-runtime/state/models";
import { MessageId, ProviderThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { deriveContextWindowBreakdown, estimateTextTokens } from "./ComposerContextMeter.logic";

type VisibleItem = ThreadStructure["visibleTurnItems"][number];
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

  it("breaks down active context into system, tools, and messages after compaction", () => {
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
    expect(byCategory.get("messages")?.tokens).toBe(4_000);
    expect(byCategory.get("tools")?.tokens).toBe(10_003);
    expect(byCategory.get("system")?.tokens).toBe(50_000 - 4_000 - 10_003);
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
    expect(breakdown!.segments.map((segment) => segment.category)).toEqual(["tools", "messages"]);
    expect(breakdown!.segments.reduce((sum, segment) => sum + segment.tokens, 0)).toBe(1_000);
  });

  it("merges system and tool context when wire compaction omitted tool outputs", () => {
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
            attachments: [],
          }),
          visible({
            type: "dynamic_tool",
            toolName: "read_file",
            input: { path: "big.ts" },
            outputOmitted: true,
          }),
        ],
      },
    );

    expect(breakdown).not.toBeNull();
    expect(breakdown!.segments.map((segment) => [segment.category, segment.tokens])).toEqual([
      ["system_and_tools", 199_000],
      ["messages", 1_000],
    ]);
  });

  it("returns null when there are no visible items or usedTokens is zero", () => {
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
    ).toBeNull();
  });
});
