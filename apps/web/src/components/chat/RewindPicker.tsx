import type { MessageId, RunId } from "@t3tools/contracts";
import type { TimestampFormat } from "@t3tools/contracts/settings";
import { resolveUserMessagePresentation } from "@t3tools/client-runtime/user-message";
import { replaceComposerContextReferences } from "@t3tools/shared/composerContextReferences";
import type { ChatMessage } from "../../types";
import { T, useGT } from "gt-react";
import { useRef, type KeyboardEvent } from "react";
import { deriveRevertTurnCountByUserMessageId } from "../../session-logic";
import { formatDateTimeTimestamp } from "../../timestampFormat";
import { Button } from "../ui/button";
import { DialogDescription, DialogHeader, DialogPopup, DialogTitle } from "../ui/dialog";
import type { MessagesTimelineHistoryControls } from "./MessagesTimeline";
import { deriveUnsettledRunId, type TimelineLatestRun } from "./MessagesTimeline.logic";

export type RewindPickerProps = Pick<
  Parameters<typeof deriveRevertTurnCountByUserMessageId>[0],
  "timelineEntries" | "checkpoints" | "threadStartCheckpointAvailable" | "availableRevertTurnCounts"
> & {
  readonly history: MessagesTimelineHistoryControls | undefined;
  readonly latestRun: TimelineLatestRun | null;
  readonly runningRunId: RunId | null;
  readonly timestampFormat: TimestampFormat;
  readonly onSelect: (turnCount: number, messageId: MessageId) => void;
};

export function rewindPromptPreview(message: ChatMessage) {
  const { text } = resolveUserMessagePresentation(message);
  return (
    replaceComposerContextReferences(text, (ref) => ref.label).trim() ||
    message.attachments?.map((attachment) => attachment.name).join(", ")
  );
}

export function navigateRewindOptions(event: KeyboardEvent<HTMLDivElement>) {
  if (event.nativeEvent.isComposing || event.defaultPrevented) return;
  if (event.key === "Enter" && event.repeat) event.preventDefault();
  const previous = event.key === "ArrowUp" || event.key === "ArrowLeft";
  if (!previous && event.key !== "ArrowDown" && event.key !== "ArrowRight") return;
  const options = Array.from(
    event.currentTarget.querySelectorAll<HTMLButtonElement>("[data-rewind-option]:enabled"),
  );
  if (!options.length) return;
  event.preventDefault();
  const index = options.findIndex((option) => option === event.target);
  const next = index < 0 ? (previous ? options.length - 1 : 0) : index + (previous ? -1 : 1);
  options[(next + options.length) % options.length]?.focus();
}

export function RewindPicker(props: RewindPickerProps) {
  const gt = useGT();
  const latest = useRef<HTMLButtonElement>(null);
  const { history, timelineEntries } = props;
  const targets = deriveRevertTurnCountByUserMessageId({
    timelineEntries,
    checkpoints: props.checkpoints,
    availableRevertTurnCounts: props.availableRevertTurnCounts,
    threadStartCheckpointAvailable: props.threadStartCheckpointAvailable,
    historyGaps: history?.gaps,
    unsettledRunId: deriveUnsettledRunId(props.latestRun, props.runningRunId),
  });
  const turns = timelineEntries.flatMap((entry) => {
    if (entry.kind !== "message") return [];
    const { message } = entry;
    const turnCount = targets.get(message.id);
    if (turnCount === undefined) return [];
    return [{ message, turnCount, prompt: rewindPromptPreview(message) }];
  });
  return (
    <DialogPopup initialFocus={() => latest.current ?? true} onKeyDown={navigateRewindOptions}>
      <DialogHeader>
        <DialogTitle>
          <T>Rewind conversation</T>
        </DialogTitle>
        <DialogDescription>
          <T>Use ↑ and ↓ to choose a message. Press Enter to see restore options.</T>
        </DialogDescription>
      </DialogHeader>
      <div className="mx-3 mb-3 max-h-[55dvh] overflow-y-auto overscroll-contain">
        {history?.hasMoreHistory && (
          <div className="flex justify-center pb-2">
            <Button
              variant="ghost"
              size="sm"
              data-rewind-option=""
              disabled={history.loading}
              onClick={() => history.onLoadEarlier()}
            >
              {history.loading ? gt`Loading earlier turns…` : gt`Load earlier turns`}
            </Button>
          </div>
        )}
        {history?.error && (
          <p role="alert" className="px-3 text-sm text-destructive-foreground">
            {history.error}
          </p>
        )}
        {turns.length === 0 && (
          <p className="p-3 text-sm text-muted-foreground">
            <T>No messages available to rewind.</T>
          </p>
        )}
        {turns.map(({ message, turnCount, prompt }, index) => (
          <button
            type="button"
            key={message.id}
            data-rewind-option=""
            ref={index === turns.length - 1 ? latest : undefined}
            className="flex w-full cursor-pointer items-center gap-4 rounded-lg px-3 py-2.5 text-start text-sm outline-none hover:bg-accent/50 focus:bg-primary/10 focus:text-foreground focus:ring-1 focus:ring-inset focus:ring-primary/30"
            onFocus={(event) => event.currentTarget.scrollIntoView({ block: "nearest" })}
            onClick={() => props.onSelect(turnCount, message.id)}
          >
            <span dir="auto" className="line-clamp-2 min-w-0 flex-1 wrap-anywhere">
              {prompt}
            </span>
            <time
              dateTime={message.createdAt}
              className="shrink-0 text-xs tabular-nums text-muted-foreground"
            >
              {formatDateTimeTimestamp(message.createdAt, props.timestampFormat)}
            </time>
          </button>
        ))}
      </div>
    </DialogPopup>
  );
}
