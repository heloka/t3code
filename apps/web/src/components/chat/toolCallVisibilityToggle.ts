import type { ToolCallVisibility } from "@t3tools/contracts/settings";
import { mSource, msg, type Msg } from "gt-react";

import { getClientSettings, updateClientSettings } from "../../hooks/useSettings";
import type { MessageResolver } from "../../i18n/messages";
import { toastManager } from "../ui/toast";

export const TOOL_CALL_VISIBILITY_LABELS: Record<ToolCallVisibility, string | Msg> = {
  showAll: msg("Show all"),
  hideSuccessful: msg("Hide successful"),
  hideAll: msg("Hide all"),
  zen: msg({ context: "tool call visibility" })`Zen`,
};

let lastDetailedVisibility: Exclude<ToolCallVisibility, "zen"> = "showAll";

function nextToggledToolCallVisibility(current: ToolCallVisibility): ToolCallVisibility {
  if (current === "zen") {
    return lastDetailedVisibility;
  }
  lastDetailedVisibility = current;
  return "zen";
}

function setToolCallVisibilityWithToast(
  next: ToolCallVisibility,
  resolve: MessageResolver = mSource,
): void {
  if (next !== "zen") {
    lastDetailedVisibility = next;
  }
  updateClientSettings({ toolCallVisibility: next });
  toastManager.add({
    type: "info",
    title: resolve(msg`Execution details: ${{ mode: resolve(TOOL_CALL_VISIBILITY_LABELS[next]) }}`),
  });
}

export function toggleToolCallVisibility(resolve: MessageResolver = mSource): ToolCallVisibility {
  const current = getClientSettings().toolCallVisibility;
  const next = nextToggledToolCallVisibility(current);
  setToolCallVisibilityWithToast(next, resolve);
  return next;
}
