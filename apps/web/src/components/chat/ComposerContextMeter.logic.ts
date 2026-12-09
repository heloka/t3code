import type { ThreadStructure } from "@t3tools/client-runtime/state/models";
import type { ProviderThreadId } from "@t3tools/contracts";

export interface ContextBreakdownSource {
  readonly visibleTurnItems: ThreadStructure["visibleTurnItems"];
  readonly messages: ThreadStructure["messages"];
  readonly activeProviderThreadId?: ProviderThreadId | null;
}

export type ContextBreakdownCategory = "system" | "tools" | "system_and_tools" | "messages";

export interface ContextBreakdownSegment {
  readonly category: ContextBreakdownCategory;
  readonly tokens: number;
  readonly shareOfWindow: number;
}

export interface ContextBreakdown {
  readonly segments: readonly ContextBreakdownSegment[];
  readonly totalTokens: number;
}

const IMAGE_ATTACHMENT_ESTIMATED_TOKENS = 1_000;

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

function estimateUnknownTokens(value: unknown): number {
  if (value === null || value === undefined) return 0;
  if (typeof value === "string") return estimateTextTokens(value);
  try {
    return estimateTextTokens(JSON.stringify(value));
  } catch {
    return 0;
  }
}

function isRetiredProviderItem(
  providerThreadId: ProviderThreadId | null | undefined,
  activeProviderThreadId: ProviderThreadId | null | undefined,
): boolean {
  return (
    activeProviderThreadId != null &&
    providerThreadId != null &&
    providerThreadId !== activeProviderThreadId
  );
}

export function deriveContextWindowBreakdown(
  usage: {
    readonly usedTokens: number;
    readonly maxTokens: number | null;
  },
  source: ContextBreakdownSource | null | undefined,
): ContextBreakdown | null {
  if (!source || usage.usedTokens <= 0) return null;

  const { visibleTurnItems, messages, activeProviderThreadId } = source;
  const messagesById = new Map(messages.map((message) => [message.id, message]));

  // Only items after the most recent completed compaction remain in the active context window.
  let startIndex = 0;
  let compactionSummaryTokens = 0;
  for (let index = visibleTurnItems.length - 1; index >= 0; index -= 1) {
    const item = visibleTurnItems[index]?.item;
    if (
      item?.type === "compaction" &&
      item.status === "completed" &&
      !isRetiredProviderItem(item.providerThreadId, activeProviderThreadId)
    ) {
      startIndex = index + 1;
      compactionSummaryTokens = estimateTextTokens(item.summary);
      break;
    }
  }

  let rawMessages = compactionSummaryTokens;
  let rawTools = 0;
  let hasOmittedToolContent = false;

  for (let index = startIndex; index < visibleTurnItems.length; index += 1) {
    const item = visibleTurnItems[index]?.item;
    if (!item || isRetiredProviderItem(item.providerThreadId, activeProviderThreadId)) continue;

    switch (item.type) {
      case "user_message": {
        const message = messagesById.get(item.messageId);
        const text = item.textOmitted ? (message?.text ?? item.text) : item.text;
        rawMessages += estimateTextTokens(text);
        if (item.context) {
          rawMessages += estimateUnknownTokens(item.context);
        }
        for (const attachment of item.attachments) {
          rawMessages +=
            attachment.type === "image"
              ? IMAGE_ATTACHMENT_ESTIMATED_TOKENS
              : estimateUnknownTokens(attachment);
        }
        break;
      }
      case "assistant_message": {
        const message = messagesById.get(item.messageId);
        rawMessages += estimateTextTokens(message?.text);
        break;
      }
      case "proposed_plan": {
        rawMessages += estimateTextTokens(item.markdown);
        break;
      }
      case "user_input_request": {
        rawMessages += estimateUnknownTokens(item.questions);
        if (item.questionAnswer) {
          rawMessages += estimateUnknownTokens(item.questionAnswer);
        }
        break;
      }
      case "todo_list": {
        rawMessages += estimateTextTokens(item.explanation);
        rawMessages += estimateUnknownTokens(item.steps);
        break;
      }
      case "handoff": {
        hasOmittedToolContent = true;
        rawMessages += estimateTextTokens(item.summary);
        break;
      }
      case "command_execution": {
        if (item.outputOmitted) hasOmittedToolContent = true;
        rawTools += estimateTextTokens(item.input) + estimateTextTokens(item.output);
        break;
      }
      case "dynamic_tool": {
        if (item.outputOmitted) hasOmittedToolContent = true;
        rawTools +=
          estimateTextTokens(item.toolName) +
          estimateUnknownTokens(item.input) +
          estimateUnknownTokens(item.output);
        break;
      }
      case "file_change": {
        rawTools +=
          estimateTextTokens(item.fileName) +
          estimateTextTokens(item.diffStr) +
          estimateTextTokens(item.oldStr) +
          estimateTextTokens(item.newStr) +
          estimateUnknownTokens(item.changes);
        break;
      }
      case "file_search": {
        rawTools += estimateTextTokens(item.pattern) + estimateUnknownTokens(item.results);
        break;
      }
      case "web_search": {
        rawTools += estimateUnknownTokens(item.patterns) + estimateUnknownTokens(item.results);
        break;
      }
      case "subagent": {
        if (item.promptOmitted || item.resultOmitted) hasOmittedToolContent = true;
        rawTools += estimateTextTokens(item.prompt) + estimateTextTokens(item.result);
        break;
      }
      default:
        break;
    }
  }

  const rawVisible = rawMessages + rawTools;
  if (rawVisible <= 0) return null;

  const denom =
    usage.maxTokens !== null && usage.maxTokens > 0 ? usage.maxTokens : usage.usedTokens;
  let rawSegments: Array<{
    readonly category: ContextBreakdownCategory;
    readonly tokens: number;
  }>;

  if (hasOmittedToolContent) {
    // Wire compaction strips settled tool outputs (`outputOmitted`), so client-side tool text
    // cannot be separated from system/definition overhead without understating tool usage.
    const messagesTokens = Math.min(rawMessages, usage.usedTokens);
    const systemAndToolsTokens = Math.max(0, usage.usedTokens - messagesTokens);
    rawSegments = [
      { category: "system_and_tools", tokens: systemAndToolsTokens },
      { category: "messages", tokens: messagesTokens },
    ];
  } else {
    let systemTokens: number;
    let toolsTokens: number;
    let messagesTokens: number;
    if (rawVisible <= usage.usedTokens) {
      systemTokens = usage.usedTokens - rawVisible;
      toolsTokens = rawTools;
      messagesTokens = rawMessages;
    } else {
      systemTokens = 0;
      toolsTokens = Math.round((rawTools / rawVisible) * usage.usedTokens);
      messagesTokens = Math.max(0, usage.usedTokens - toolsTokens);
    }
    rawSegments = [
      { category: "system", tokens: systemTokens },
      { category: "tools", tokens: toolsTokens },
      { category: "messages", tokens: messagesTokens },
    ];
  }

  const segments: ContextBreakdownSegment[] = rawSegments
    .filter((entry) => entry.tokens > 0)
    .map((entry) => ({
      category: entry.category,
      tokens: entry.tokens,
      shareOfWindow: Math.min(100, (entry.tokens / denom) * 100),
    }));

  if (segments.length === 0) return null;
  return {
    segments,
    totalTokens: usage.usedTokens,
  };
}
