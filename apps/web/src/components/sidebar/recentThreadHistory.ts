import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";

import type { DraftId, DraftThreadState } from "../../composerDraftStore";

const MAX_RECENT_THREAD_KEYS = 24;
const DRAFT_KEY_PREFIX = "draft:";

let recentThreadKeys: string[] = [];

export type PreviousThreadTarget =
  | { readonly kind: "thread"; readonly threadRef: ScopedThreadRef }
  | { readonly kind: "draft"; readonly draftId: DraftId };

export function draftRecencyKey(draftId: DraftId): string {
  return `${DRAFT_KEY_PREFIX}${draftId}`;
}

export function collectOpenDraftIds(
  draftThreadsByThreadKey: Readonly<Record<string, Pick<DraftThreadState, "promotedTo">>>,
): ReadonlySet<string> {
  const openDraftIds = new Set<string>();
  for (const [draftId, draft] of Object.entries(draftThreadsByThreadKey)) {
    if (draft.promotedTo == null) {
      openDraftIds.add(draftId);
    }
  }
  return openDraftIds;
}

export function recordRecentThreadKey(key: string | null): void {
  if (!key || recentThreadKeys[0] === key) return;
  recentThreadKeys = [key, ...recentThreadKeys.filter((entry) => entry !== key)].slice(
    0,
    MAX_RECENT_THREAD_KEYS,
  );
}

export function resetRecentThreadHistory(): void {
  recentThreadKeys = [];
}

function resolveCandidateKey(
  key: string,
  currentKey: string | null,
  openableThreadByKey: ReadonlyMap<string, ScopedThreadRef>,
  openDraftIds: ReadonlySet<string>,
): PreviousThreadTarget | null {
  if (key === currentKey) return null;
  if (key.startsWith(DRAFT_KEY_PREFIX)) {
    const draftId = key.slice(DRAFT_KEY_PREFIX.length);
    if (draftId.length > 0 && openDraftIds.has(draftId)) {
      return { kind: "draft", draftId: draftId as DraftId };
    }
    return null;
  }
  const threadRef = openableThreadByKey.get(key);
  return threadRef ? { kind: "thread", threadRef } : null;
}

export function resolvePreviousThreadTarget(options: {
  readonly currentKey: string | null;
  readonly threads: ReadonlyArray<
    Pick<EnvironmentThreadShell, "environmentId" | "id" | "deletedAt" | "archivedAt">
  >;
  readonly openDraftIds: ReadonlySet<string>;
  readonly threadLastVisitedAtById: Readonly<Record<string, string>>;
  readonly recentKeys?: ReadonlyArray<string>;
}): PreviousThreadTarget | null {
  const { currentKey, threads, openDraftIds, threadLastVisitedAtById } = options;
  const openableThreadByKey = new Map<string, ScopedThreadRef>();
  for (const thread of threads) {
    if (thread.deletedAt != null || thread.archivedAt != null) continue;
    const ref = scopeThreadRef(thread.environmentId, thread.id);
    openableThreadByKey.set(scopedThreadKey(ref), ref);
  }

  for (const key of options.recentKeys ?? recentThreadKeys) {
    const target = resolveCandidateKey(key, currentKey, openableThreadByKey, openDraftIds);
    if (target) return target;
  }

  // Fallback after a reload/restart before the in-memory MRU stack has two entries.
  let latestThreadRef: ScopedThreadRef | null = null;
  let latestVisitedAtMs = Number.NEGATIVE_INFINITY;
  for (const [key, visitedAt] of Object.entries(threadLastVisitedAtById)) {
    if (key === currentKey) continue;
    const threadRef = openableThreadByKey.get(key);
    if (!threadRef) continue;
    const visitedAtMs = Date.parse(visitedAt);
    if (!Number.isFinite(visitedAtMs)) continue;
    if (visitedAtMs > latestVisitedAtMs) {
      latestVisitedAtMs = visitedAtMs;
      latestThreadRef = threadRef;
    }
  }
  return latestThreadRef ? { kind: "thread", threadRef: latestThreadRef } : null;
}
