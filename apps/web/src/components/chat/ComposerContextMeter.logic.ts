import type { ThreadStructure } from "@t3tools/client-runtime/state/models";
import type { ProviderThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";

export interface ContextBreakdownSource {
  readonly visibleTurnItems: ReadonlyArray<OrchestrationV2ProjectedTurnItem>;
  readonly messages: ThreadStructure["messages"];
  readonly activeProviderThreadId?: ProviderThreadId | null;
  readonly hasMoreHistory?: boolean;
}

export type ContextBreakdownThread = Omit<ContextBreakdownSource, "visibleTurnItems"> & {
  readonly threadRef: ScopedThreadRef;
};

const VISIBLE_CATEGORIES = [
  "user",
  "assistant",
  "tool_calls",
  "tool_results",
  "summaries",
] as const;
export type ContextBreakdownCategory = (typeof VISIBLE_CATEGORIES)[number] | "unattributed";

const REFERENCE_KINDS = [
  "image",
  "file",
  "terminal",
  "element",
  "preview-annotation",
  "review-comment",
  "mention",
  "skill",
  "thread",
  "environment",
  "response",
] as const;
export type ContextReferenceKind = (typeof REFERENCE_KINDS)[number] | "other";

export interface ContextBreakdownSegment {
  readonly category: ContextBreakdownCategory;
  readonly tokens: number;
  readonly shareOfWindow: number;
}

export interface ContextBreakdown {
  readonly segments: readonly ContextBreakdownSegment[];
  readonly references: ReadonlyMap<ContextReferenceKind, number>;
  readonly attachmentCount: number;
  readonly omittedToolBodies: number;
  readonly scaled: boolean;
  readonly hasMoreHistory: boolean;
}

export function estimateTextTokens(text: string | null | undefined): number {
  if (!text) return 0;
  let cjk = 0;
  let other = 0;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (
      (code >= 0x3000 && code <= 0x9fff) ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0xac00 && code <= 0xd7af)
    ) {
      cjk += 1;
    } else {
      other += 1;
    }
  }
  return Math.round(cjk / 1.5 + other / 3.8);
}

function estimatePayloadTokens(value: unknown): number {
  if (value === null || value === undefined) return 0;
  if (typeof value === "string") return estimateTextTokens(value);
  try {
    return estimateTextTokens(JSON.stringify(value));
  } catch {
    return 0;
  }
}

type ContextItem = OrchestrationV2ProjectedTurnItem["item"];

export function deriveContextWindowBreakdown(
  usage: {
    readonly usedTokens: number;
    readonly maxTokens: number | null;
    readonly updatedAt?: string;
  },
  source: ContextBreakdownSource | null | undefined,
): ContextBreakdown | null {
  if (!source || !Number.isFinite(usage.usedTokens) || usage.usedTokens <= 0) return null;

  const { visibleTurnItems, messages, activeProviderThreadId } = source;
  const reportedAt = usage.updatedAt === undefined ? Infinity : Date.parse(usage.updatedAt);
  function inSnapshot(item: ContextItem) {
    if (
      activeProviderThreadId != null &&
      item.providerThreadId != null &&
      item.providerThreadId !== activeProviderThreadId
    ) {
      return false;
    }
    const at = item.startedAt ?? ("updatedAt" in item ? item.updatedAt : null);
    return at == null || Number.isNaN(reportedAt) || DateTime.toEpochMillis(at) <= reportedAt;
  }

  const messagesById = new Map(messages.map((message) => [message.id, message]));
  const references = new Map<ContextReferenceKind, number>();
  const raw = { user: 0, assistant: 0, tool_calls: 0, tool_results: 0, summaries: 0 };
  let attachmentCount = 0;
  let omittedToolBodies = 0;
  let firstIndex = 0;
  for (let index = visibleTurnItems.length - 1; index >= 0; index -= 1) {
    const item = visibleTurnItems[index]?.item;
    if (item?.type !== "compaction" || item.status !== "completed" || !inSnapshot(item)) continue;
    const completedAt = item.completedAt ?? item.updatedAt;
    if (completedAt != null && DateTime.toEpochMillis(completedAt) > reportedAt) continue;
    firstIndex = index + 1;
    raw.summaries = estimateTextTokens(item.summary);
    break;
  }

  for (let index = firstIndex; index < visibleTurnItems.length; index += 1) {
    const item = visibleTurnItems[index]?.item;
    if (!item || !inSnapshot(item)) continue;

    switch (item.type) {
      case "user_message": {
        const message = messagesById.get(item.messageId);
        raw.user += estimateTextTokens(item.textOmitted ? (message?.text ?? item.text) : item.text);
        attachmentCount += item.attachments.length;
        for (const reference of item.context?.records ?? []) {
          const kind = REFERENCE_KINDS.find((kind) => reference.kind === kind) ?? "other";
          references.set(kind, (references.get(kind) ?? 0) + 1);
        }
        break;
      }
      case "assistant_message":
        raw.assistant += estimateTextTokens(
          item.textOmitted ? (messagesById.get(item.messageId)?.text ?? item.text) : item.text,
        );
        break;
      case "handoff":
        raw.summaries += estimateTextTokens(item.summary);
        break;
      case "command_execution":
        raw.tool_calls += estimateTextTokens(item.input);
        if (item.outputOmitted) omittedToolBodies += 1;
        else raw.tool_results += estimateTextTokens(item.output);
        break;
      case "dynamic_tool":
        raw.tool_calls += estimateTextTokens(item.toolName) + estimatePayloadTokens(item.input);
        if (item.outputOmitted) omittedToolBodies += 1;
        else raw.tool_results += estimatePayloadTokens(item.output);
        break;
      case "file_change":
        raw.tool_calls += estimateTextTokens(item.fileName);
        raw.tool_results += estimateTextTokens(item.diffStr);
        break;
      case "file_search":
        raw.tool_calls += estimateTextTokens(item.pattern);
        raw.tool_results += estimatePayloadTokens(item.results);
        break;
      case "web_search":
        raw.tool_calls += estimatePayloadTokens(item.patterns);
        raw.tool_results += estimatePayloadTokens(item.results);
        break;
      case "subagent":
        if (!item.promptOmitted) raw.tool_calls += estimateTextTokens(item.prompt);
        if (!item.resultOmitted) raw.tool_results += estimateTextTokens(item.result);
        if (item.promptOmitted || item.resultOmitted) omittedToolBodies += 1;
        break;
    }
  }

  const rawTotal = VISIBLE_CATEGORIES.reduce((total, category) => total + raw[category], 0);
  const scaled = rawTotal > usage.usedTokens;
  const scale = scaled ? usage.usedTokens / rawTotal : 1;
  const denominator = Math.max(usage.usedTokens, usage.maxTokens ?? 0);
  const segments: ContextBreakdownSegment[] = [];
  let runningTotal = 0;
  for (const category of VISIBLE_CATEGORIES) {
    const previous = Math.round(runningTotal * scale);
    runningTotal += raw[category];
    const tokens = Math.round(runningTotal * scale) - previous;
    if (tokens > 0)
      segments.push({ category, tokens, shareOfWindow: (tokens / denominator) * 100 });
  }
  const unattributed = usage.usedTokens - Math.round(rawTotal * scale);
  if (unattributed > 0) {
    segments.push({
      category: "unattributed",
      tokens: unattributed,
      shareOfWindow: (unattributed / denominator) * 100,
    });
  }
  return {
    segments,
    references,
    attachmentCount,
    omittedToolBodies,
    scaled,
    hasMoreHistory: source.hasMoreHistory === true && firstIndex === 0,
  };
}
