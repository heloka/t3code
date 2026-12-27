import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { type DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { readVisibleThreadShells } from "~/state/entities";
import {
  isThreadRoutePathname,
  resolveActiveThreadRouteRef,
  type ThreadRouteTarget,
} from "~/threadRoutes";
import { useUiStateStore } from "~/uiStateStore";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  collectOpenDraftIds,
  draftRecencyKey,
  resolvePreviousThreadTarget,
} from "./recentThreadHistory";
import { applySidebarEnvironmentFilter } from "./customSidebarEnvironmentFilter";

// A subthread can share its parent's sidebar row, but it has its own navigation history.
export function useCurrentThreadRecencyKey(target: ThreadRouteTarget | null) {
  return useComposerDraftStore((store) => {
    const draftId = target?.kind === "draft" ? target.draftId : null;
    const ref = resolveActiveThreadRouteRef(
      target,
      draftId ? store.getDraftSession(draftId) : null,
      draftId ? store.getPromotedDraftRedirect(draftId) : null,
    );
    return ref ? scopedThreadKey(ref) : draftId ? draftRecencyKey(draftId) : null;
  });
}

export async function navigateToPreviousThread(
  currentKey: string | null,
  {
    navigateToDraft,
    navigateToThread,
    getPathname,
  }: {
    readonly navigateToDraft: (draftId: DraftId) => Promise<unknown> | void;
    readonly navigateToThread: (ref: ScopedThreadRef) => Promise<unknown> | void;
    readonly getPathname: () => string;
  },
) {
  const drafts = useComposerDraftStore.getState().draftThreadsByThreadKey;
  const target = resolvePreviousThreadTarget({
    currentKey,
    threads: readVisibleThreadShells(),
    openDraftIds: collectOpenDraftIds(drafts),
    threadLastVisitedAtById: useUiStateStore.getState().threadLastVisitedAtById,
  });
  if (!target) return false;
  const draft = target.kind === "draft" ? drafts[target.draftId] : undefined;
  const environmentId =
    target.kind === "thread" ? target.threadRef.environmentId : draft?.environmentId;
  if (!environmentId) return false;

  if (target.kind === "draft") {
    await navigateToDraft(target.draftId);
    if (getPathname() !== `/draft/${encodeURIComponent(target.draftId)}`) return false;
  } else {
    await navigateToThread(target.threadRef);
    if (!isThreadRoutePathname(getPathname(), target.threadRef)) return false;
  }
  const excluded = new Set(useUiStateStore.getState().sidebarExcludedEnvironmentIds);
  if (excluded.delete(environmentId)) applySidebarEnvironmentFilter(excluded);
  return true;
}
