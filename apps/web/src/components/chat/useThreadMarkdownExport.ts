import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { msg, useMessages } from "gt-react";

import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { readProject, readThreadTimelineTurnItems } from "~/state/entities";
import { stackedThreadToast, toastManager } from "../ui/toast";
import {
  buildThreadExportFilename,
  downloadMarkdownFile,
  formatThreadAsMarkdown,
} from "./threadMarkdownExport";

export type ThreadMarkdownExportAction =
  | "copy-markdown"
  | "export-markdown:dialogue"
  | "export-markdown:with-tools";

export function useThreadMarkdownExport() {
  const m = useMessages();
  const { copyToClipboard: copyMarkdownToClipboard } = useCopyToClipboard<{ threadId: ThreadId }>({
    onCopy: () => {
      toastManager.add(
        stackedThreadToast({
          type: "success",
          title: m(msg("Copied conversation as Markdown")),
        }),
      );
    },
    onError: (error) => {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: m(msg("Failed to copy Markdown")),
          description: thrownErrorMessage(error, m) ?? m(msg("An error occurred.")),
        }),
      );
    },
  });

  return (
    action: ThreadMarkdownExportAction,
    threadRef: ScopedThreadRef,
    thread: {
      readonly id: ThreadId;
      readonly title: string;
      readonly projectId: ProjectId | null;
      readonly branch?: string | null;
    },
  ) => {
    const items = readThreadTimelineTurnItems(threadRef);
    if (items.length === 0) {
      toastManager.add(
        stackedThreadToast({
          type: "info",
          title: m(msg("Open this thread first to export its conversation")),
        }),
      );
      return;
    }
    const project = thread.projectId
      ? readProject(scopeProjectRef(threadRef.environmentId, thread.projectId))
      : null;
    const markdown = formatThreadAsMarkdown({
      title: thread.title,
      projectTitle: project?.title ?? null,
      branch: thread.branch ?? null,
      items,
      includeToolSummary: action === "export-markdown:with-tools",
    });
    if (action === "copy-markdown") {
      copyMarkdownToClipboard(markdown, { threadId: thread.id });
      return;
    }
    const filename = buildThreadExportFilename(thread.title);
    downloadMarkdownFile(filename, markdown);
    toastManager.add(
      stackedThreadToast({
        type: "success",
        title: m(msg`Exported ${{ filename }}`),
      }),
    );
  };
}
