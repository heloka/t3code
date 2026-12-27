import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  MAX_PROMPT_SNIPPETS,
  MAX_PROMPT_SNIPPET_CONTENT_LENGTH,
  MAX_PROMPT_SNIPPET_TITLE_LENGTH,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { msg, useGT, useMessages } from "gt-react";
import {
  ArrowLeftRightIcon,
  BookmarkIcon,
  BookmarkPlusIcon,
  EyeIcon,
  TextSearchIcon,
} from "lucide-react";

import { updateClientSettings, useClientSettings } from "~/hooks/useSettings";
import { type ComposerThreadTarget, useComposerDraftStore } from "~/composerDraftStore";
import { randomUUID } from "~/lib/utils";
import { readVisibleThreadShells } from "~/state/entities";
import { buildThreadRouteParams, type ThreadRouteTarget } from "~/threadRoutes";
import { useUiStateStore } from "~/uiStateStore";
import { openPromptHistory } from "./chat/CustomChatOverlays";
import {
  ADDON_ICON_CLASS,
  ITEM_ICON_CLASS,
  type CommandPaletteActionItem,
  type CommandPaletteSubmenuItem,
} from "./CommandPalette.logic";
import {
  TOOL_CALL_VISIBILITY_LABELS,
  toggleToolCallVisibility,
} from "./chat/toolCallVisibilityToggle";
import {
  collectOpenDraftIds,
  draftRecencyKey,
  resolvePreviousThreadTarget,
} from "./sidebar/recentThreadHistory";
import { toastManager } from "./ui/toast";

type CustomPaletteItem = CommandPaletteActionItem | CommandPaletteSubmenuItem;

export function useCustomCommandPaletteActions({
  activeThreadKey,
  activeThread,
  paletteRouteTarget,
}: {
  readonly activeThreadKey: string | null;
  readonly activeThread: Pick<EnvironmentThreadShell, "environmentId" | "id"> | null | undefined;
  readonly paletteRouteTarget: ThreadRouteTarget | null;
}): {
  readonly topActions: readonly CustomPaletteItem[];
  readonly snippetActions: readonly CustomPaletteItem[];
  readonly switchPreviousAction: CommandPaletteActionItem;
} {
  const gt = useGT();
  const messages = useMessages();
  const navigate = useNavigate();
  const promptSnippets = useClientSettings((settings) => settings.promptSnippets);
  const toolCallVisibility = useClientSettings((settings) => settings.toolCallVisibility);

  const promptLinkTarget: ComposerThreadTarget | null = paletteRouteTarget
    ? paletteRouteTarget.kind === "server"
      ? paletteRouteTarget.threadRef
      : paletteRouteTarget.draftId
    : null;
  const activeDraftText = useComposerDraftStore((store) =>
    promptLinkTarget ? (store.getComposerDraft(promptLinkTarget)?.prompt.trim() ?? "") : "",
  );

  const topActions: CustomPaletteItem[] = [
    {
      kind: "action",
      value: "toggle-tool-call-visibility",
      title: gt`Toggle execution details`,
      description: messages(TOOL_CALL_VISIBILITY_LABELS[toolCallVisibility]),
      searchTerms: ["verbose", "zen", "tool calls", "transcript", "details", "compact"],
      icon: <EyeIcon className={ITEM_ICON_CLASS} />,
      shortcutCommand: "chat.toggleToolCallVisibility",
      run: async () => {
        toggleToolCallVisibility(messages);
      },
    },
  ];
  if (activeThreadKey !== null) {
    topActions.push({
      kind: "action",
      value: "prompt-history",
      title: gt`Search prompt history`,
      searchTerms: ["reuse", "recall", "prompts"],
      icon: <TextSearchIcon className={ITEM_ICON_CLASS} />,
      shortcutCommand: "chat.promptHistory",
      run: async () => {
        openPromptHistory(activeThreadKey);
      },
    });
  }

  const snippetActions: CustomPaletteItem[] = [];
  if (promptLinkTarget !== null) {
    if (promptSnippets.length > 0) {
      snippetActions.push({
        kind: "submenu",
        value: "insert-prompt-snippet",
        title: gt`Insert prompt snippet`,
        searchTerms: ["snippet", "template", "quick prompt", "saved"],
        icon: <BookmarkIcon className={ITEM_ICON_CLASS} />,
        addonIcon: <BookmarkIcon className={ADDON_ICON_CLASS} />,
        groups: [
          {
            value: "prompt-snippets",
            label: gt`Prompt snippets`,
            items: promptSnippets.map((snippet) => ({
              kind: "action",
              value: `prompt-snippet:${snippet.id}`,
              title: snippet.title,
              description: snippet.content.replace(/\s+/g, " ").trim(),
              searchTerms: [snippet.title, snippet.content],
              icon: <BookmarkIcon className={ITEM_ICON_CLASS} />,
              run: async () => {
                const store = useComposerDraftStore.getState();
                const current = store.getComposerDraft(promptLinkTarget)?.prompt ?? "";
                const next = current ? `${current}\n\n${snippet.content}` : snippet.content;
                store.setPrompt(promptLinkTarget, next);
              },
            })),
          },
        ],
      });
    }
    if (activeDraftText.length > 0 && promptSnippets.length < MAX_PROMPT_SNIPPETS) {
      snippetActions.push({
        kind: "action",
        value: "save-draft-as-prompt-snippet",
        title: gt`Save draft as prompt snippet`,
        searchTerms: ["snippet", "template", "save prompt"],
        icon: <BookmarkPlusIcon className={ITEM_ICON_CLASS} />,
        run: async () => {
          const content = activeDraftText.slice(0, MAX_PROMPT_SNIPPET_CONTENT_LENGTH);
          const firstLine = content.split(/\r?\n/)[0]?.trim() ?? "";
          const title = (firstLine || gt`Saved snippet`).slice(0, MAX_PROMPT_SNIPPET_TITLE_LENGTH);
          const id = randomUUID();
          await updateClientSettings({
            promptSnippets: [...promptSnippets, { id, title, content }],
          });
          toastManager.add({
            type: "success",
            title: messages(msg`Saved prompt snippet "${{ title }}"`),
          });
        },
      });
    }
  }
  snippetActions.push({
    kind: "action",
    value: "manage-prompt-snippets",
    title: gt`Manage prompt snippets`,
    searchTerms: ["snippet", "template", "quick prompt", "settings"],
    icon: <BookmarkIcon className={ITEM_ICON_CLASS} />,
    run: async () => {
      await navigate({ to: "/settings/chat", hash: "prompt-snippets" });
    },
  });

  const switchPreviousAction: CommandPaletteActionItem = {
    kind: "action",
    value: "action:thread-switch-previous",
    searchTerms: ["previous", "last", "recent", "switch", "toggle", "thread", "window", "alt+w"],
    title: gt`Switch to previous thread`,
    icon: <ArrowLeftRightIcon className={ITEM_ICON_CLASS} />,
    shortcutCommand: "thread.switchPrevious",
    run: async () => {
      const currentKey = activeThread
        ? scopedThreadKey(scopeThreadRef(activeThread.environmentId, activeThread.id))
        : paletteRouteTarget?.kind === "draft"
          ? draftRecencyKey(paletteRouteTarget.draftId)
          : null;
      const target = resolvePreviousThreadTarget({
        currentKey,
        threads: readVisibleThreadShells(),
        openDraftIds: collectOpenDraftIds(useComposerDraftStore.getState().draftThreadsByThreadKey),
        threadLastVisitedAtById: useUiStateStore.getState().threadLastVisitedAtById,
      });
      if (!target) {
        toastManager.add({ type: "info", title: gt`No previous thread to switch to` });
        return;
      }
      if (target.kind === "draft") {
        await navigate({ to: "/draft/$draftId", params: { draftId: target.draftId } });
        return;
      }
      await navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(target.threadRef),
      });
    },
  };

  return { topActions, snippetActions, switchPreviousAction };
}
