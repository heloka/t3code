import { mSource, msg } from "gt-react";
import { EraserIcon } from "lucide-react";

import type { MessageResolver } from "../../i18n/messages";

import type { ComposerBannerStackItem } from "./ComposerBannerStack";

/** Shown while `/clear` is armed; dismissing it keeps the current conversation. */
export function freshSessionBannerItem(
  onUndo: () => void,
  resolve: MessageResolver = mSource,
  compact = false,
): ComposerBannerStackItem {
  return {
    id: "fresh-session",
    variant: "info",
    icon: <EraserIcon />,
    title: compact
      ? resolve(msg("Your next message will use compacted context"))
      : resolve(msg("Your next message starts a fresh session")),
    description: compact
      ? resolve(msg("The transcript and files stay unchanged. Dismiss to cancel."))
      : resolve(msg("The agent won't see earlier messages in this thread.")),
    dismissLabel: resolve(msg("Keep the current session")),
    onDismiss: onUndo,
  };
}
