import { useGT } from "gt-react";
import { HistoryIcon, XIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { getDocumentActivity, subscribeDocumentActivity } from "../../lib/documentActivity";
import { useOwnerWindow } from "../../lib/ownerWindow";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import * as DateTime from "effect/DateTime";
import { useTimelineVisibleTurnItems } from "../../state/entities";
import { Button } from "../ui/button";
import { markdownPlainText } from "./timelineMinimapItems";

const departures = new WeakMap<Window, Map<string, number>>();
const MIN_AWAY_MS = 3 * 60_000;

export function SessionRecap({
  thread,
  approvalAt,
  questionAt,
  completedAt,
  onJump,
}: {
  thread: ScopedThreadRef;
  approvalAt: string | undefined;
  questionAt: string | undefined;
  completedAt: string | null;
  onJump: () => void;
}) {
  const gt = useGT();
  const threadKey = scopedThreadKey(thread);
  const view = useOwnerWindow();
  const [away, setAway] = useState<{ start: number; end: number } | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- track time outside this chat across route changes and window deactivation
  useEffect(() => {
    const times = departures.get(view) ?? new Map<string, number>();
    departures.set(view, times);
    const leave = () => {
      if (times.has(threadKey)) return;
      times.set(threadKey, Date.now());
      if (times.size > 200) times.delete(times.keys().next().value!);
    };
    const sync = () => {
      const { visible, focused } = getDocumentActivity(view);
      if (!visible || !focused) return leave();
      const start = times.get(threadKey);
      if (start === undefined) return;
      times.delete(threadKey);
      const end = Date.now();
      if (end - start >= MIN_AWAY_MS) setAway({ start, end });
    };
    const unsubscribe = subscribeDocumentActivity(sync, view);
    sync();
    return () => {
      unsubscribe();
      leave();
    };
  }, [threadKey, view]);
  const rows = useTimelineVisibleTurnItems(away ? thread : null);
  if (!away) return null;
  const during = (time: string | null | undefined) => {
    if (!time) return false;
    const at = Date.parse(time);
    return at > away.start && at <= away.end;
  };
  const reply = rows.findLast(({ item }) => {
    if (item.type !== "assistant_message" || !item.text.trim()) return false;
    const at = DateTime.toEpochMillis(item.updatedAt);
    return at > away.start && at <= away.end;
  })?.item;
  const summary = during(approvalAt)
    ? gt`Needs approval`
    : during(questionAt)
      ? gt`Waiting for your answer`
      : reply?.type === "assistant_message"
        ? markdownPlainText(reply.text.slice(0, 500))
        : during(completedAt)
          ? gt`Run completed`
          : null;
  if (!summary) return null;
  return (
    <div className="flex min-w-0 items-center gap-2 border-b border-border/60 bg-muted/30 px-4 py-1 text-sm">
      <button
        type="button"
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded py-1 text-start text-muted-foreground hover:text-foreground"
        onClick={() => {
          setAway(null);
          onJump();
        }}
      >
        <HistoryIcon aria-hidden className="size-3.5 shrink-0" />
        <span className="shrink-0 font-medium">{gt`While you were away`}</span>
        <span className="truncate text-foreground" dir="auto">
          {summary}
        </span>
      </button>
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label={gt`Dismiss recap`}
        onClick={() => setAway(null)}
      >
        <XIcon />
      </Button>
    </div>
  );
}
