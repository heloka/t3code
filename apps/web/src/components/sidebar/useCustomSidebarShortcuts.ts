import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ResolvedKeybindingsConfig } from "@t3tools/contracts/keybindings";
import { useGT } from "gt-react";
import { useEffect } from "react";

import { isCommandPaletteOpen } from "~/commandPaletteBus";
import type { DraftId } from "~/composerDraftStore";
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
import { navigateToPreviousThread } from "./previousThreadNavigation";
import { draftRecencyKey, recordRecentThreadKey } from "./recentThreadHistory";
import { nextAttentionThread } from "./SidebarNeedsYou";

export function useCustomSidebarShortcuts({
  routeRowKey,
  routeRowThreadKey,
  routeTarget,
  routeThreadRef,
  threads,
  operableEnvironments,
  keybindings,
  getPathname,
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
  readonly getPathname: () => string;
  readonly navigateToDraft: (draftId: DraftId) => Promise<unknown> | void;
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
    void navigateToPreviousThread(currentRecencyKey, {
      navigateToDraft,
      navigateToThread,
      getPathname,
    })
      .catch(() => false)
      .then((landed) => {
        if (!landed) toastManager.add({ type: "info", title: gt`No previous thread to switch to` });
      });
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
