import type { OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts/orchestrationV2";
import { replaceComposerContextReferences } from "@t3tools/shared/composerContextReferences";

export interface ThreadMarkdownExportInput {
  readonly title: string;
  readonly projectTitle?: string | null;
  readonly branch?: string | null;
  readonly items: ReadonlyArray<OrchestrationV2ProjectedTurnItem>;
  readonly includeToolSummary?: boolean;
}

function summarizeToolItem(item: OrchestrationV2ProjectedTurnItem["item"]): string | null {
  switch (item.type) {
    case "file_change": {
      const additions = item.additions ?? 0;
      const deletions = item.deletions ?? 0;
      const stats = additions > 0 || deletions > 0 ? ` (+${additions} / -${deletions})` : "";
      // oxlint-disable-next-line t3code/no-untranslated-copy -- exported Markdown keeps portable English tool summaries
      return `- Edited \`${item.fileName}\`${stats}`;
    }
    case "command_execution": {
      const firstLine = item.input.split(/\r?\n/)[0]?.trim() ?? "";
      if (!firstLine) return null;
      const compact = firstLine.length > 120 ? `${firstLine.slice(0, 117)}...` : firstLine;
      const exitSuffix =
        item.exitCode !== undefined && item.exitCode !== 0 ? ` (exit ${item.exitCode})` : "";
      // oxlint-disable-next-line t3code/no-untranslated-copy -- exported Markdown keeps portable English tool summaries
      return `- Ran \`${compact.replaceAll("`", "\\`")}\`${exitSuffix}`;
    }
    case "file_search":
      // oxlint-disable-next-line t3code/no-untranslated-copy -- exported Markdown keeps portable English tool summaries
      return item.pattern ? `- Searched files for \`${item.pattern}\`` : null;
    case "web_search":
      return item.patterns && item.patterns.length > 0
        ? // oxlint-disable-next-line t3code/no-untranslated-copy -- exported Markdown keeps portable English tool summaries
          `- Web search: ${item.patterns.map((pattern) => `\`${pattern}\``).join(", ")}`
        : null;
    default:
      return null;
  }
}

export function formatThreadAsMarkdown({
  title,
  projectTitle,
  branch,
  items,
  includeToolSummary = false,
}: ThreadMarkdownExportInput): string {
  const lines: string[] = [];
  const heading = title.trim() || "Conversation";
  lines.push(`# ${heading}`);

  const meta: string[] = [];
  if (projectTitle?.trim()) meta.push(`Project: ${projectTitle.trim()}`);
  if (branch?.trim()) meta.push(`Branch: \`${branch.trim()}\``);
  if (meta.length > 0) {
    lines.push("", `> ${meta.join(" · ")}`);
  }

  let pendingTools: string[] = [];
  const flushTools = () => {
    if (!includeToolSummary || pendingTools.length === 0) {
      pendingTools = [];
      return;
    }
    lines.push(
      "",
      "<details>",
      `<summary>Tool activity (${pendingTools.length})</summary>`,
      "",
      ...pendingTools,
      "",
      "</details>",
    );
    pendingTools = [];
  };

  for (const row of items) {
    const { item } = row;
    if (item.type === "user_message") {
      flushTools();
      const text = replaceComposerContextReferences(item.text, (ref) => ref.label).trim();
      if (!text) continue;
      lines.push("", "---", "", "## User", "", text);
      continue;
    }
    if (item.type === "assistant_message") {
      const text = item.text.trim();
      if (!text) continue;
      flushTools();
      lines.push("", "## Assistant", "", text);
      continue;
    }
    if (item.type === "proposed_plan") {
      const markdown = item.markdown.trim();
      if (!markdown) continue;
      flushTools();
      lines.push("", "### Proposed Plan", "", markdown);
      continue;
    }
    if (includeToolSummary) {
      const summary = summarizeToolItem(item);
      if (summary) pendingTools.push(summary);
    }
  }
  flushTools();

  return `${lines.join("\n").trim()}\n`;
}

export function buildThreadExportFilename(title: string): string {
  const cleaned = title
    .trim()
    .replace(/[<>:"/\\|?*\u0000-\u001F]+/g, "-")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 80);
  return `${cleaned || "conversation"}.md`;
}

export function downloadMarkdownFile(
  filename: string,
  content: string,
  targetDocument: Document = document,
): void {
  const blob = new Blob([content], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = targetDocument.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = "noopener";
  targetDocument.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}
