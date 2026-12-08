import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  isDelegatedAppThread,
  isProviderNativeSubagentThread,
  type EnvironmentId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { ChevronDownIcon, ChevronRightIcon, InboxIcon } from "lucide-react";
import { useId, useState } from "react";

import { liveShellEnvironmentIdsAtom } from "../../state/shell";
import { cn } from "../../lib/utils";

type AttentionReason = "approval" | "question" | "subagent-approval" | "subagent-question";
type AttentionItem = { thread: EnvironmentThreadShell; reason: AttentionReason };

function attentionReason(thread: EnvironmentThreadShell): AttentionReason | null {
  const delegated = isDelegatedAppThread(thread.source);
  // Use direct requests: the parent's subagent indicator only summarizes the child's request.
  if (isProviderNativeSubagentThread(thread.source)) return null;
  if (thread.hasPendingApprovals) return delegated ? "subagent-approval" : "approval";
  if (thread.hasPendingUserInput) {
    if (!delegated) return "question";
    // Delegated questions go to the coordinator. Secret and link cards require the user.
    if (thread.source.pendingRuntimeRequest?.userOnly === true) return "subagent-question";
  }
  return null;
}

export function SidebarNeedsYou({
  threads,
  operableEnvironments,
  environmentLabelById,
  onThreadActivate,
}: {
  threads: ReadonlyArray<EnvironmentThreadShell>;
  operableEnvironments: ReadonlySet<EnvironmentId>;
  environmentLabelById: ReadonlyMap<EnvironmentId, string>;
  onThreadActivate: (ref: ScopedThreadRef) => void;
}) {
  const liveEnvironmentIds = useAtomValue(liveShellEnvironmentIdsAtom);
  const items = threads.flatMap((thread) => {
    if (
      !operableEnvironments.has(thread.environmentId) ||
      !liveEnvironmentIds.has(thread.environmentId) ||
      thread.archivedAt !== null ||
      thread.handoff?.state === "departed"
    ) {
      return [];
    }
    const reason = attentionReason(thread);
    return reason === null ? [] : [{ thread, reason }];
  });
  if (items.length === 0) return null;
  return (
    <NeedsYouSection
      items={items}
      environmentLabelById={environmentLabelById}
      onThreadActivate={onThreadActivate}
    />
  );
}

function NeedsYouSection({
  items,
  environmentLabelById,
  onThreadActivate,
}: {
  items: ReadonlyArray<AttentionItem>;
  environmentLabelById: ReadonlyMap<EnvironmentId, string>;
  onThreadActivate: (ref: ScopedThreadRef) => void;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const listId = useId();
  const reasons = {
    approval: gt`Approval needed`,
    question: gt`Answer needed`,
    "subagent-approval": gt`Subagent approval needed`,
    "subagent-question": gt`Subagent needs an answer`,
  };
  const Chevron = expanded ? ChevronDownIcon : ChevronRightIcon;

  return (
    <div className="mt-1 border-y border-sidebar-border py-1">
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={listId}
        className="flex w-full cursor-pointer items-center gap-2 rounded-md px-1.5 py-2 text-left text-sm font-medium text-sidebar-foreground outline-hidden hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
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
      <ul id={listId} hidden={!expanded} className="max-h-[min(15rem,30dvh)] overflow-y-auto">
        {expanded
          ? items.map(({ thread, reason }) => {
              const ref = scopeThreadRef(thread.environmentId, thread.id);
              const environment =
                environmentLabelById.get(thread.environmentId) ?? thread.environmentId;
              return (
                <li key={scopedThreadKey(ref)}>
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
                    <span className="min-w-0">
                      <span className="block truncate text-sm leading-5 text-sidebar-foreground">
                        {thread.title}
                      </span>{" "}
                      <span className="block truncate text-xs leading-4 text-muted-foreground">
                        {gt`${{ reason: reasons[reason] }} · ${{ environment }}`}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })
          : null}
      </ul>
    </div>
  );
}
