import { useComposerDraftStore } from "~/composerDraftStore";
import { readVisibleThreadShells } from "~/state/entities";
import { useUiStateStore } from "~/uiStateStore";
import { collectOpenDraftIds, resolvePreviousThreadTarget } from "./recentThreadHistory";

export function revealPreviousThread(currentKey: string | null) {
  const { sidebarExcludedEnvironmentIds, threadLastVisitedAtById } = useUiStateStore.getState();
  const target = resolvePreviousThreadTarget({
    currentKey,
    threads: readVisibleThreadShells(),
    openDraftIds: collectOpenDraftIds(useComposerDraftStore.getState().draftThreadsByThreadKey),
    threadLastVisitedAtById,
  });
  if (
    target?.kind === "thread" &&
    sidebarExcludedEnvironmentIds.includes(target.threadRef.environmentId)
  ) {
    useUiStateStore.setState({
      sidebarExcludedEnvironmentIds: sidebarExcludedEnvironmentIds.filter(
        (id) => id !== target.threadRef.environmentId,
      ),
    });
  }
  return target;
}
