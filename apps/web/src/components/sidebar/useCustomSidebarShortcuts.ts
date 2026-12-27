import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId, ResolvedKeybindingsConfig, ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useEffect } from "react";

import { isCommandPaletteOpen } from "~/commandPaletteBus";
import { type DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { useStableCallback } from "~/hooks/useStableCallback";
import { resolveShortcutCommand } from "~/keybindings";
import { isModelPickerOpen } from "~/modelPickerVisibility";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { isInsideKeybindingCapture } from "~/shortcuts/dispatcher";
import { liveShellEnvironmentIdsAtom } from "~/state/shell";
import type { ThreadRouteTarget } from "~/threadRoutes";
import { useUiStateStore } from "~/uiStateStore";
import { threadShortcutContext } from "../Sidebar.logic";
import { TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR } from "../chat/composerFocusRedirect";
import { toastManager } from "../ui/toast";
import {
  collectOpenDraftIds,
  draftRecencyKey,
  recordRecentThreadKey,
  resolvePreviousThreadTarget,
} from "./recentThreadHistory";
import { nextAttentionThread } from "./SidebarNeedsYou";

export function useCustomSidebarShortcuts({
  routeRowKey,
  routeRowThreadKey,
  routeTarget,
  routeThreadRef,
  threads,
  operableEnvironments,
  keybindings,
  navigateToDraft,
  navigateToThread,
  onNeedsYouThreadActivate,
}: {
  readonly routeRowKey: string | null;
  readonly routeRowThreadKey: string | null;
  readonly routeTarget: ThreadRouteTarget | null;
  readonly routeThreadRef: ScopedThreadRef | null;
  readonly threads: readonly EnvironmentThreadShell[];
  readonly operableEnvironments: ReadonlySet<EnvironmentId>;
  readonly keybindings: ResolvedKeybindingsConfig;
  readonly navigateToDraft: (draftId: DraftId) => void;
  readonly navigateToThread: (ref: ScopedThreadRef) => Promise<unknown> | void;
  readonly onNeedsYouThreadActivate: (ref: ScopedThreadRef) => void;
}): void {
  const gt = useGT();
  const currentRecencyKey =
    routeRowThreadKey ??
    (routeTarget?.kind === "draft" ? draftRecencyKey(routeTarget.draftId) : null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- records committed thread routes into module MRU history so Alt+W survives modal pages
  useEffect(() => {
    recordRecentThreadKey(currentRecencyKey);
  }, [currentRecencyKey]);

  const jumpToAttention = useStableCallback(() => {
    const next = nextAttentionThread(
      threads,
      operableEnvironments,
      appAtomRegistry.get(liveShellEnvironmentIdsAtom),
      routeRowKey,
      useUiStateStore.getState().threadLastVisitedAtById,
    );
    if (next) onNeedsYouThreadActivate(next);
    else toastManager.add({ type: "info", title: gt`No other pending or unread threads` });
  });

  const switchToPreviousThread = useStableCallback(() => {
    const target = resolvePreviousThreadTarget({
      currentKey: currentRecencyKey,
      threads,
      openDraftIds: collectOpenDraftIds(useComposerDraftStore.getState().draftThreadsByThreadKey),
      threadLastVisitedAtById: useUiStateStore.getState().threadLastVisitedAtById,
    });
    if (!target) {
      toastManager.add({ type: "info", title: gt`No previous thread to switch to` });
      return;
    }
    if (target.kind === "draft") {
      navigateToDraft(target.draftId);
      return;
    }
    void navigateToThread(target.threadRef);
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to window keydown for custom attention and previous-thread shortcuts
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || isCommandPaletteOpen() || isModelPickerOpen()) {
        return;
      }
      if (isInsideKeybindingCapture(event.target)) return;
      const command = resolveShortcutCommand(event, keybindings, {
        platform: navigator.platform,
        matchCommand: (candidate) =>
          candidate === "thread.nextAttention" || candidate === "thread.switchPrevious",
        readContext: () => threadShortcutContext(routeThreadRef),
      });
      if (command !== "thread.nextAttention" && command !== "thread.switchPrevious") return;
      if (
        event.isComposing ||
        event.keyCode === 229 ||
        document.querySelector(TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR)
      ) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (command === "thread.nextAttention") jumpToAttention();
      else switchToPreviousThread();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [jumpToAttention, keybindings, routeThreadRef, switchToPreviousThread]);
}
