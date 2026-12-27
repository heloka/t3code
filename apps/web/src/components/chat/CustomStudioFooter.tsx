import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { OrchestrationV2ProviderTurn } from "@t3tools/contracts/orchestrationV2";
import type { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import { type RefObject, useSyncExternalStore } from "react";

import { type ComposerThreadTarget, useComposerDraftStore } from "~/composerDraftStore";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useTheme } from "~/hooks/useTheme";
import { getThemeDefinition, resolveThemeHalf, subscribeToCustomThemes } from "~/themePalette";
import type { ChatComposerHandle } from "./ChatComposer";
import { ComposerContextMeter } from "./ComposerContextMeter";
import type { ContextBreakdownThread } from "./ComposerContextMeter.logic";
import { ComposerSessionStatsBar } from "./ComposerSessionStatsBar";
import { ComposerUsageLimitsControl } from "./ComposerUsageLimitsControl";
import { openPromptHistory, PromptHistoryHost } from "./CustomChatOverlays";
import type { ComposerPromptHistory } from "./composerPromptHistory";
import { TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR } from "./composerFocusRedirect";
import { toggleToolCallVisibility } from "./toolCallVisibilityToggle";

export function useCustomStudioTheme() {
  const { resolvedTheme, theme, themeHalves } = useTheme();
  const footerTheme = useSyncExternalStore(
    subscribeToCustomThemes,
    () => getThemeDefinition(resolveThemeHalf(theme, themeHalves, resolvedTheme)),
    () => null,
  );
  const themeUsesCenteredFooter =
    footerTheme?.css?.includes("[data-composer-centered-footer]") === true;
  const themeUsesInlineComposer =
    themeUsesCenteredFooter && footerTheme?.css?.includes("[data-composer-inline]") === true;
  return { resolvedTheme, themeUsesCenteredFooter, themeUsesInlineComposer };
}

export function CustomComposerTrailing({
  showComposerSessionStats,
  themeUsesCenteredFooter,
  isServerThread,
  hasServerProjection,
  hasMoreHistory,
  providerTurns,
  footerContextWindow,
  contextBreakdownSource,
  activeDriver,
}: {
  readonly showComposerSessionStats: boolean;
  readonly themeUsesCenteredFooter: boolean;
  readonly isServerThread: boolean;
  readonly hasServerProjection: boolean;
  readonly hasMoreHistory: boolean;
  readonly providerTurns: ReadonlyArray<OrchestrationV2ProviderTurn>;
  readonly footerContextWindow: ContextWindowSnapshot | null;
  readonly contextBreakdownSource: ContextBreakdownThread | null;
  readonly activeDriver: ProviderDriverKind | null;
}) {
  return (
    <>
      {themeUsesCenteredFooter || (isServerThread && hasServerProjection) ? (
        <ComposerSessionStatsBar
          enabled={showComposerSessionStats}
          centered={themeUsesCenteredFooter}
          hasMoreHistory={hasMoreHistory}
          providerTurns={providerTurns}
          threadRef={contextBreakdownSource?.threadRef ?? null}
        />
      ) : null}
      {themeUsesCenteredFooter && (showComposerSessionStats || footerContextWindow) ? (
        <ComposerContextMeter
          usage={footerContextWindow}
          showPercentage
          breakdownSource={contextBreakdownSource}
        />
      ) : null}
      <ComposerUsageLimitsControl
        enabled={showComposerSessionStats}
        centered={themeUsesCenteredFooter}
        activeDriver={activeDriver}
      />
    </>
  );
}

function shouldIgnoreCustomChatShortcut(event: KeyboardEvent, ownerDocument: Document): boolean {
  return (
    event.repeat ||
    event.isComposing ||
    event.keyCode === 229 ||
    Boolean(ownerDocument.querySelector(TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR))
  );
}

export function useCustomChatShortcuts({
  ownerDocument,
  routeThreadKey,
  onStepTurn,
}: {
  readonly ownerDocument: Document;
  readonly routeThreadKey: string;
  readonly onStepTurn: (direction: "previous" | "next") => void;
}) {
  const stepTurn = useStableCallback(onStepTurn);
  return {
    "chat.promptHistory": ({ event }: { readonly event: KeyboardEvent }) => {
      if (shouldIgnoreCustomChatShortcut(event, ownerDocument)) return;
      openPromptHistory(routeThreadKey);
    },
    "chat.toggleToolCallVisibility": ({ event }: { readonly event: KeyboardEvent }) => {
      if (shouldIgnoreCustomChatShortcut(event, ownerDocument)) return;
      toggleToolCallVisibility();
    },
    "chat.previousTurn": ({ event }: { readonly event: KeyboardEvent }) => {
      if (shouldIgnoreCustomChatShortcut(event, ownerDocument)) return;
      stepTurn("previous");
    },
    "chat.nextTurn": ({ event }: { readonly event: KeyboardEvent }) => {
      if (shouldIgnoreCustomChatShortcut(event, ownerDocument)) return;
      stepTurn("next");
    },
  };
}

export function CustomPromptHistoryOverlay({
  threadKey,
  thread,
  read,
  composerDraftTarget,
  composerRef,
  disabled,
}: {
  readonly threadKey: string;
  readonly thread: ScopedThreadRef;
  readonly read: () => ComposerPromptHistory;
  readonly composerDraftTarget: ComposerThreadTarget;
  readonly composerRef: RefObject<ChatComposerHandle | null>;
  readonly disabled: boolean;
}) {
  return (
    <PromptHistoryHost
      threadKey={threadKey}
      thread={thread}
      read={read}
      insert={({ prompt, mentions }) => {
        if (disabled) return false;
        const store = useComposerDraftStore.getState();
        const current = store.getComposerDraft(composerDraftTarget)?.prompt;
        if (!composerRef.current?.insertTextAtEnd(current ? "\n\n" + prompt : prompt)) return false;
        store.addThreadContexts(composerDraftTarget, mentions.threadContexts, {
          appendReference: false,
        });
        store.addEnvironmentContexts(composerDraftTarget, mentions.environmentContexts, {
          appendReference: false,
        });
        return true;
      }}
    />
  );
}
