import { hasUnseenCompletion } from "@t3tools/client-runtime/state/thread-status";
import { resolveThreadLastVisitedAt } from "../Sidebar.logic";
import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { type ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  isDelegatedAppThread,
  isProviderNativeSubagentThread,
} from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import { T, useGT, useMessages } from "gt-react";
import { ChevronDownIcon, ChevronRightIcon, InboxIcon } from "lucide-react";
import { useId, useState } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { cn } from "../../lib/utils";
import { liveShellEnvironmentIdsAtom } from "../../state/shell";
import { formatRelativeElapsed } from "@t3tools/client-runtime/relative-time";
import { Button } from "../ui/button";

type AttentionReason = "approval" | "question" | "subagent-approval" | "subagent-question";
type AttentionItem = {
  thread: EnvironmentThreadShell;
  reason: AttentionReason;
  ref: ScopedThreadRef;
  key: string;
  requestedAt: number | null;
};

function oldestRequest(
  thread: EnvironmentThreadShell,
): Pick<AttentionItem, "reason" | "requestedAt"> | null {
  // The parent and native subagent summaries can refer to the same request.
  if (isProviderNativeSubagentThread(thread.source)) return null;
  if (!thread.hasPendingApprovals && !thread.hasPendingUserInput) return null;
  const delegated = isDelegatedAppThread(thread.source);
  const request = thread.source.pendingRuntimeRequest;
  const directAt = request == null ? null : DateTime.toEpochMillis(request.createdAt);
  const approvalAt =
    request != null && request.kind !== "auth_refresh" && request.kind !== "user_input"
      ? directAt
      : null;
  const actionableQuestion =
    thread.hasPendingUserInput && (!delegated || request?.userOnly === true);
  let questionAt = request?.kind === "user_input" ? directAt : null;
  if (actionableQuestion && !delegated) {
    for (const task of thread.pendingBackgroundTasks) {
      if (!task.needsUserAction || !task.needsUserActionAt) continue;
      const at = Date.parse(task.needsUserActionAt);
      if (Number.isFinite(at) && (questionAt === null || at < questionAt)) questionAt = at;
    }
    if (questionAt === null && thread.pendingUserInputAt) {
      const at = Date.parse(thread.pendingUserInputAt);
      if (Number.isFinite(at)) questionAt = at;
    }
  }
  if (
    thread.hasPendingApprovals &&
    (!actionableQuestion || (approvalAt ?? Infinity) <= (questionAt ?? Infinity))
  ) {
    return { reason: delegated ? "subagent-approval" : "approval", requestedAt: approvalAt };
  }
  return actionableQuestion
    ? { reason: delegated ? "subagent-question" : "question", requestedAt: questionAt }
    : null;
}

function compareAttentionItems(left: AttentionItem, right: AttentionItem) {
  const age = (left.requestedAt ?? Infinity) - (right.requestedAt ?? Infinity);
  return age || (left.key < right.key ? -1 : left.key > right.key ? 1 : 0);
}

function canVisit(
  thread: EnvironmentThreadShell,
  operable: ReadonlySet<EnvironmentId>,
  live: ReadonlySet<EnvironmentId>,
) {
  return (
    operable.has(thread.environmentId) &&
    live.has(thread.environmentId) &&
    thread.archivedAt === null &&
    thread.handoff?.state !== "departed"
  );
}

function pendingAttentionItems(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  operableEnvironments: ReadonlySet<EnvironmentId>,
  liveEnvironmentIds: ReadonlySet<EnvironmentId>,
) {
  return threads
    .flatMap((thread): AttentionItem[] => {
      if (!canVisit(thread, operableEnvironments, liveEnvironmentIds)) return [];
      const request = oldestRequest(thread);
      if (request === null) return [];
      const ref = scopeThreadRef(thread.environmentId, thread.id);
      return [
        {
          thread,
          ...request,
          ref,
          key: scopedThreadKey(ref),
        },
      ];
    })
    .sort(compareAttentionItems);
}

export function nextAttentionThread(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  operable: ReadonlySet<EnvironmentId>,
  live: ReadonlySet<EnvironmentId>,
  currentKey: string | null,
  localVisits: Readonly<Record<string, string | undefined>>,
) {
  const pending = pendingAttentionItems(threads, operable, live);
  const current = pending.findIndex((item) => item.key === currentKey);
  const next = pending[current + 1];
  if (next) return next.ref;
  let unread: ScopedThreadRef | null = null;
  let oldest = Infinity;
  for (const thread of threads) {
    if (
      !canVisit(thread, operable, live) ||
      thread.hasPendingApprovals ||
      thread.hasPendingUserInput ||
      isProviderNativeSubagentThread(thread.source) ||
      isDelegatedAppThread(thread.source) ||
      thread.latestRun?.status !== "completed" ||
      !thread.latestRun.completedAt
    )
      continue;
    const ref = scopeThreadRef(thread.environmentId, thread.id);
    const key = scopedThreadKey(ref);
    if (
      key === currentKey ||
      !hasUnseenCompletion({
        latestRun: thread.latestRun,
        lastVisitedAt: resolveThreadLastVisitedAt(thread.lastVisitedAt, localVisits[key]),
      })
    )
      continue;
    const at = Date.parse(thread.latestRun.completedAt);
    if (at < oldest) {
      unread = ref;
      oldest = at;
    }
  }
  return unread ?? pending.find((item) => item.key !== currentKey)?.ref ?? null;
}

interface NeedsYouProps {
  threads: ReadonlyArray<EnvironmentThreadShell>;
  operableEnvironments: ReadonlySet<EnvironmentId>;
  environmentLabelById: ReadonlyMap<EnvironmentId, string>;
  onThreadActivate: (ref: ScopedThreadRef) => void;
}

export function SidebarNeedsYou(props: NeedsYouProps) {
  const liveEnvironmentIds = useAtomValue(liveShellEnvironmentIdsAtom);
  return <NeedsYouList {...props} liveEnvironmentIds={liveEnvironmentIds} />;
}

export function NeedsYouList({
  threads,
  operableEnvironments,
  environmentLabelById,
  onThreadActivate,
  liveEnvironmentIds,
}: NeedsYouProps & { liveEnvironmentIds: ReadonlySet<EnvironmentId> }) {
  const items = pendingAttentionItems(threads, operableEnvironments, liveEnvironmentIds);
  const next = items[0];
  if (next === undefined) return null;
  return (
    <NeedsYouSection
      items={items}
      next={next.ref}
      environmentLabelById={environmentLabelById}
      onThreadActivate={onThreadActivate}
    />
  );
}

function NeedsYouSection({
  items,
  next,
  environmentLabelById,
  onThreadActivate,
}: {
  items: ReadonlyArray<AttentionItem>;
  next: ScopedThreadRef;
  environmentLabelById: ReadonlyMap<EnvironmentId, string>;
  onThreadActivate: (ref: ScopedThreadRef) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const listId = useId();
  const Chevron = expanded ? ChevronDownIcon : ChevronRightIcon;

  return (
    <div className="mt-1 border-y border-sidebar-border py-1">
      <div className="flex items-center gap-1">
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={listId}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-1 rounded-md px-1.5 py-2 text-left text-sm font-medium text-sidebar-foreground outline-hidden hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          onClick={() => setExpanded(!expanded)}
        >
          <InboxIcon aria-hidden="true" className="size-4 shrink-0 text-warning-foreground" />
          <span className="min-w-0 flex-1 truncate">
            <T>Needs you</T>
          </span>{" "}
          <span className="shrink-0 text-xs tabular-nums text-warning-foreground">
            {items.length}
          </span>
          <Chevron aria-hidden="true" className="size-3 shrink-0 text-muted-foreground" />
        </button>
        <Button size="xs" variant="ghost" onClick={() => onThreadActivate(next)}>
          <T>Handle next</T>
        </Button>
      </div>
      <div id={listId} hidden={!expanded}>
        {expanded ? (
          <NeedsYouQueue
            items={items}
            environmentLabelById={environmentLabelById}
            onThreadActivate={onThreadActivate}
          />
        ) : null}
      </div>
    </div>
  );
}

function NeedsYouQueue({
  items,
  environmentLabelById,
  onThreadActivate,
}: {
  items: ReadonlyArray<AttentionItem>;
  environmentLabelById: ReadonlyMap<EnvironmentId, string>;
  onThreadActivate: (ref: ScopedThreadRef) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const nowMs = Date.parse(`${useNowMinute()}:00.000Z`);
  const reasons = {
    approval: gt`Approval needed`,
    question: gt`Answer needed`,
    "subagent-approval": gt`Subagent approval needed`,
    "subagent-question": gt`Subagent needs an answer`,
  };

  return (
    <ol className="max-h-[min(15rem,30dvh)] overflow-y-auto">
      {items.map(({ thread, reason, ref, key, requestedAt }) => {
        const environment = environmentLabelById.get(thread.environmentId) ?? thread.environmentId;
        const timestamp = requestedAt === null ? null : new Date(requestedAt).toISOString();
        const age =
          requestedAt === null ? null : formatRelativeElapsed(nowMs - requestedAt, messages);
        return (
          <li key={key}>
            <button
              type="button"
              className="flex w-full cursor-pointer items-center gap-2 rounded-md px-1.5 py-1.5 text-left outline-hidden hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              onClick={() => onThreadActivate(ref)}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "size-1.5 shrink-0 rounded-full",
                  reason.endsWith("approval") ? "bg-warning" : "bg-info",
                )}
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm leading-5 text-sidebar-foreground">
                  {thread.title}
                </span>{" "}
                <span className="block truncate text-xs leading-4 text-muted-foreground">
                  {gt`${{ reason: reasons[reason] }} · ${{ environment }}`}
                </span>
              </span>{" "}
              {timestamp !== null && age !== null ? (
                <time
                  dateTime={timestamp}
                  className="shrink-0 text-xs tabular-nums text-muted-foreground"
                >
                  {age.suffix === null ? age.label : gt`Waiting ${{ duration: age.value }}`}
                </time>
              ) : null}
            </button>
          </li>
        );
      })}
    </ol>
  );
}
