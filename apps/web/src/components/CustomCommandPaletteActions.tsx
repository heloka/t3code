import { useNavigate, useRouter } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { ArrowLeftRightIcon, EyeIcon, TextSearchIcon } from "lucide-react";

import { useClientSettings } from "~/hooks/useSettings";
import { buildThreadRouteParams, type ThreadRouteTarget } from "~/threadRoutes";
import { openPromptHistory } from "./chat/CustomChatOverlays";
import { ITEM_ICON_CLASS, type CommandPaletteActionItem } from "./CommandPalette.logic";
import {
  TOOL_CALL_VISIBILITY_LABELS,
  toggleToolCallVisibility,
} from "./chat/toolCallVisibilityToggle";
import {
  navigateToPreviousThread,
  useCurrentThreadRecencyKey,
} from "./sidebar/previousThreadNavigation";
import { toastManager } from "./ui/toast";

export function useCustomCommandPaletteActions({
  activeThreadKey,
  paletteRouteTarget,
}: {
  readonly activeThreadKey: string | null;
  readonly paletteRouteTarget: ThreadRouteTarget | null;
}): {
  readonly topActions: readonly CommandPaletteActionItem[];
  readonly switchPreviousAction: CommandPaletteActionItem;
} {
  const gt = useGT();
  const messages = useMessages();
  const navigate = useNavigate();
  const router = useRouter();
  const currentKey = useCurrentThreadRecencyKey(paletteRouteTarget);
  const toolCallVisibility = useClientSettings((settings) => settings.toolCallVisibility);

  const topActions: CommandPaletteActionItem[] = [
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

  const switchPreviousAction: CommandPaletteActionItem = {
    kind: "action",
    value: "action:thread-switch-previous",
    searchTerms: ["previous", "last", "recent", "switch", "toggle", "thread", "window", "alt+w"],
    title: gt`Switch to previous thread`,
    icon: <ArrowLeftRightIcon className={ITEM_ICON_CLASS} />,
    shortcutCommand: "thread.switchPrevious",
    run: async () => {
      const landed = await navigateToPreviousThread(currentKey, {
        getPathname: () => router.state.location.pathname,
        navigateToDraft: (draftId) => navigate({ to: "/draft/$draftId", params: { draftId } }),
        navigateToThread: (threadRef) =>
          navigate({
            to: "/$environmentId/$threadId",
            params: buildThreadRouteParams(threadRef),
          }),
      });
      if (!landed) toastManager.add({ type: "info", title: gt`No previous thread to switch to` });
    },
  };

  return { topActions, switchPreviousAction };
}
