import { CommandDialog } from "../ui/command";
import { PromptHistoryPicker, type PromptHistoryPickerProps } from "./PromptHistoryPicker";
import type {
  ContextCompactionRange,
  RunId,
  EnvironmentId,
  MessageId,
  OrchestrationV2ThreadProjection,
  ScopedThreadRef,
  ThreadId,
} from "@t3tools/contracts";
import { rewindFileRestore } from "@t3tools/client-runtime/state/thread-repositories";
import { useAtomValue } from "@effect/atom-react";
import { useRef } from "react";
import { T, Var, useGT } from "gt-react";
import { Atom } from "effect/reactivity";

import { appAtomRegistry } from "~/rpc/atomRegistry";
import { useRightPanelStore } from "~/rightPanelStore";
import { DeviceSetup } from "../device/DeviceSetup";
import { PullRequestThreadDialog } from "../PullRequestThreadDialog";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { RewindPicker, type RewindPickerProps, navigateRewindOptions } from "./RewindPicker";
import { WizardPopup } from "../ui/wizard";
import { findRevertCheckpoint } from "@t3tools/client-runtime/state/thread-checkpoints";
import { useDeviceState } from "../../state/device";
import { filesystemEnvironment } from "../../state/filesystem";
import { useEnvironmentQuery } from "../../state/query";
import { registerChatOverlay } from "./threadOverlayRetention";

/**
 * Open state for overlays the chat view hosts. It lives in atoms rather than
 * ChatView state so opening or closing one renders only its host, not the
 * whole chat chrome. Each entry carries the thread it was opened for; a host
 * shows only its own thread's entry, and leaving that thread's route drops it.
 */
type ThreadOverlayAtom<T> = Atom.Writable<{ readonly threadKey: string; readonly value: T } | null>;

function makeThreadOverlayAtom<T>(label: string): ThreadOverlayAtom<T> {
  const atom = Atom.make<{ readonly threadKey: string; readonly value: T } | null>(null).pipe(
    Atom.keepAlive,
    Atom.withLabel(`chat:${label}`),
  );
  registerChatOverlay((shown) => {
    const entry = appAtomRegistry.get(atom);
    if (entry !== null && !shown(entry.threadKey)) closeThreadOverlay(atom);
  });
  return atom;
}

function closeThreadOverlay<T>(atom: ThreadOverlayAtom<T>): void {
  appAtomRegistry.set(atom, null);
}

function useThreadOverlay<T>(atom: ThreadOverlayAtom<T>, threadKey: string | null): T | null {
  const entry = useAtomValue(atom);
  return threadKey !== null && entry?.threadKey === threadKey ? entry.value : null;
}

const pullRequestThreadDialogAtom = makeThreadOverlayAtom<{
  readonly initialReference: string | null;
  readonly key: number;
}>("pull-request-thread-dialog");

export function openPullRequestThreadDialog(threadKey: string, reference?: string): void {
  appAtomRegistry.set(pullRequestThreadDialogAtom, {
    threadKey,
    value: { initialReference: reference ?? null, key: Date.now() },
  });
}

export function PullRequestThreadDialogHost(props: {
  readonly threadKey: string | null;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly cwd: string | null;
  readonly onPrepared: (input: {
    branch: string;
    worktreePath: string | null;
    pullRequestUrl: string;
  }) => Promise<void> | void;
}) {
  const state = useThreadOverlay(pullRequestThreadDialogAtom, props.threadKey);
  if (state === null) return null;
  // A checkout can finish after its dialog was replaced or its route left; ignore it then.
  const isCurrent = () => appAtomRegistry.get(pullRequestThreadDialogAtom)?.value === state;
  return (
    <PullRequestThreadDialog
      key={state.key}
      open
      environmentId={props.environmentId}
      threadId={props.threadId}
      cwd={props.cwd}
      initialReference={state.initialReference}
      onOpenChange={(open) => {
        if (!open && isCurrent()) closeThreadOverlay(pullRequestThreadDialogAtom);
      }}
      onPrepared={(input) => (isCurrent() ? props.onPrepared(input) : undefined)}
    />
  );
}

const deviceSetupDialogAtom = makeThreadOverlayAtom<true>("device-setup-dialog");

export function openDeviceSetupDialog(threadKey: string): void {
  appAtomRegistry.set(deviceSetupDialogAtom, { threadKey, value: true });
}

function DeviceSetupDialogContent(props: { readonly threadRef: ScopedThreadRef }) {
  const { state } = useDeviceState(props.threadRef.environmentId);
  return (
    <DeviceSetup
      environmentId={props.threadRef.environmentId}
      state={state}
      onComplete={() => {
        useRightPanelStore.getState().open(props.threadRef, "device");
        closeThreadOverlay(deviceSetupDialogAtom);
      }}
    />
  );
}

export function DeviceSetupDialogHost(props: {
  readonly threadKey: string | null;
  readonly threadRef: ScopedThreadRef | null;
}) {
  const open = useThreadOverlay(deviceSetupDialogAtom, props.threadKey) !== null;
  const { threadRef } = props;
  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) closeThreadOverlay(deviceSetupDialogAtom);
      }}
    >
      <WizardPopup>
        {open && threadRef ? <DeviceSetupDialogContent threadRef={threadRef} /> : null}
      </WizardPopup>
    </Dialog>
  );
}

const branchRestoreConfirmAtom = makeThreadOverlayAtom<true>("branch-restore-confirm");

export function openBranchRestoreConfirm(threadKey: string): void {
  appAtomRegistry.set(branchRestoreConfirmAtom, { threadKey, value: true });
}

export function BranchRestoreConfirmHost(props: {
  readonly threadKey: string | null;
  readonly threadBranch: string;
  readonly canWriteSourceControl: boolean;
  readonly onConfirm: () => void;
}) {
  const open = useThreadOverlay(branchRestoreConfirmAtom, props.threadKey) !== null;
  return (
    <AlertDialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) closeThreadOverlay(branchRestoreConfirmAtom);
      }}
    >
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>
            <T>
              Switch to{" "}
              <code className="font-medium">
                <Var>{props.threadBranch}</Var>
              </code>
              ?
            </T>
          </AlertDialogTitle>
          <AlertDialogDescription>
            <T>
              You have uncommitted changes. They'll carry over to the other branch, or block the
              switch if they conflict.
            </T>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="outline" />}>
            <T>Cancel</T>
          </AlertDialogClose>
          <Button
            variant="default"
            disabled={!props.canWriteSourceControl}
            onClick={() => {
              closeThreadOverlay(branchRestoreConfirmAtom);
              props.onConfirm();
            }}
          >
            <T>Switch branch</T>
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}

const promptHistoryAtom = makeThreadOverlayAtom<true>("prompt-history");

export function openPromptHistory(threadKey: string) {
  appAtomRegistry.set(promptHistoryAtom, { threadKey, value: true });
}

export function PromptHistoryHost(props: PromptHistoryPickerProps & { threadKey: string }) {
  const open = useThreadOverlay(promptHistoryAtom, props.threadKey) !== null;
  const close = () => closeThreadOverlay(promptHistoryAtom);
  return (
    <CommandDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      {open && <PromptHistoryPicker {...props} onClose={close} />}
    </CommandDialog>
  );
}

const rewindPickerAtom = makeThreadOverlayAtom<true>("rewind-picker");

export function openRewindPicker(threadKey: string) {
  appAtomRegistry.set(rewindPickerAtom, { threadKey, value: true });
}

export function RewindPickerHost(props: RewindPickerProps & { readonly threadKey: string }) {
  const open = useThreadOverlay(rewindPickerAtom, props.threadKey) !== null;
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) closeThreadOverlay(rewindPickerAtom);
      }}
    >
      {open && <RewindPicker {...props} />}
    </Dialog>
  );
}

interface PendingRevert {
  readonly runId?: RunId | null;
  readonly turnCount: number;
  readonly messageId: MessageId;
  readonly prompt?: string | undefined;
}

const revertConfirmAtom = makeThreadOverlayAtom<PendingRevert>("revert-confirm");

export function openRevertConfirm(threadKey: string, pending: PendingRevert): void {
  appAtomRegistry.set(revertConfirmAtom, { threadKey, value: pending });
}

export function RevertConfirmHost(props: {
  readonly threadKey: string;
  readonly environmentId: EnvironmentId;
  /** The thread's worktree, which may be a task folder. */
  readonly taskFolderPath: string | null;
  readonly projection: Pick<
    OrchestrationV2ThreadProjection,
    "checkpoints" | "checkpointScopes"
  > | null;
  readonly worktreePath: string | null;
  readonly expanded?: boolean;
  readonly onFork?: ((runId: RunId) => void) | undefined;
  readonly onCompact?: ((range: ContextCompactionRange) => void) | undefined;
  readonly onConfirm: (
    turnCount: number,
    messageId: MessageId,
    restoreFiles: boolean | "only",
  ) => void;
}) {
  const pending = useThreadOverlay(revertConfirmAtom, props.threadKey);
  const fromPicker = useThreadOverlay(rewindPickerAtom, props.threadKey) !== null;
  const gt = useGT();
  const checkpoint =
    pending === null ? undefined : findRevertCheckpoint(props.projection, pending.turnCount);
  // Only a missing snapshot depends on the task folder: its repositories may still restore.
  const taskFolderQuery = useEnvironmentQuery(
    checkpoint?.status === "missing" && props.taskFolderPath !== null
      ? filesystemEnvironment.taskFolder({
          environmentId: props.environmentId,
          input: { worktreePath: props.taskFolderPath },
        })
      : null,
  );
  const fileRestore =
    // The server refuses file restore outside an isolated worktree.
    props.projection === null || props.worktreePath === null
      ? null
      : rewindFileRestore({
          projection: props.projection,
          checkpoint,
          taskFolder: taskFolderQuery.data?.taskFolder,
        });
  const close = () => {
    closeThreadOverlay(revertConfirmAtom);
    if (fromPicker) closeThreadOverlay(rewindPickerAtom);
  };
  const confirm = (restoreFiles: boolean | "only") => {
    if (pending === null || (restoreFiles && fileRestore === null)) return;
    close();
    props.onConfirm(pending.turnCount, pending.messageId, restoreFiles);
  };
  const first = useRef<HTMLButtonElement>(null);
  const runId = pending?.runId;
  if (fromPicker && pending) {
    const compact = (direction: ContextCompactionRange["direction"]) => {
      if (!runId || !props.expanded || !props.onCompact) return;
      close();
      props.onCompact({ runId, direction });
    };
    const actions = [
      {
        label: gt`Restore conversation only`,
        detail: gt`Return this prompt to the composer and keep all files.`,
        run: () => confirm(false),
      },
      {
        label: gt`Restore conversation and code`,
        detail: gt`Rewind the chat and undo later file edits, including yours.`,
        disabled: !fileRestore,
        run: () => confirm(true),
      },
      {
        label: gt`Restore code only`,
        detail: gt`Undo later file edits, including yours. Keep the chat.`,
        disabled: !props.expanded || !fileRestore,
        run: () => confirm("only"),
      },
      {
        label: gt`Fork from here`,
        detail: gt`Start a new thread through the selected turn.`,
        disabled: !props.onFork || !runId,
        run: () => {
          if (runId && props.onFork) {
            close();
            props.onFork(runId);
          }
        },
      },
      {
        label: gt`Compact from here`,
        detail: gt`Summarize this turn and later turns for the next message.`,
        disabled: !props.expanded || !props.onCompact || !runId,
        run: () => compact("from"),
      },
      {
        label: gt`Compact earlier context`,
        detail: gt`Summarize only the turns before this one.`,
        disabled: !props.expanded || !props.onCompact || !runId || pending.turnCount === 0,
        run: () => compact("before"),
      },
    ];
    return (
      <AlertDialog
        open
        onOpenChange={(open) => {
          if (!open) closeThreadOverlay(revertConfirmAtom);
        }}
      >
        <AlertDialogPopup
          onKeyDown={navigateRewindOptions}
          initialFocus={() => first.current ?? true}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>
              <T>Rewind to before this message</T>
            </AlertDialogTitle>
            <AlertDialogDescription>
              <span dir="auto" className="line-clamp-2 wrap-anywhere">
                {pending.prompt}
              </span>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="mx-3 min-h-0 overflow-y-auto overscroll-contain">
            {actions.map((action, i) => (
              <button
                ref={i === 0 ? first : undefined}
                key={action.label}
                type="button"
                data-rewind-option=""
                disabled={action.disabled}
                className="flex w-full cursor-pointer flex-col items-start gap-0.5 rounded-lg px-3 py-2 text-start text-sm outline-none hover:bg-accent/50 focus:bg-primary/10 focus:ring-1 focus:ring-inset focus:ring-primary/30 disabled:cursor-not-allowed disabled:opacity-50"
                onClick={action.run}
              >
                <span className="font-medium">{action.label}</span>
                <span className="text-xs text-muted-foreground">{action.detail}</span>
              </button>
            ))}
          </div>
          <div className="flex shrink-0 flex-col gap-1 px-6 py-3 text-xs text-muted-foreground">
            {!props.expanded ? (
              <T>Update the server for code-only restore and partial compaction.</T>
            ) : !fileRestore ? (
              <T>Restoring code requires an isolated worktree and a file snapshot.</T>
            ) : fileRestore === "repositories" ? (
              <T>Only repository worktrees will be restored.</T>
            ) : null}
            <span>
              <T>↑ ↓ to select · Enter to confirm · Esc to go back</T>
            </span>
          </div>
        </AlertDialogPopup>
      </AlertDialog>
    );
  }
  return (
    <AlertDialog
      open={pending !== null}
      onOpenChange={(open) => {
        if (!open) closeThreadOverlay(revertConfirmAtom);
      }}
    >
      <AlertDialogPopup onKeyDown={navigateRewindOptions}>
        <AlertDialogHeader>
          <AlertDialogTitle>
            <T>Edit from here?</T>
          </AlertDialogTitle>
          {pending?.prompt && (
            <p
              dir="auto"
              className="line-clamp-3 shrink-0 wrap-anywhere rounded-lg bg-muted px-3 py-2 text-sm"
            >
              {pending.prompt}
            </p>
          )}
          <AlertDialogDescription>
            {fileRestore === "repositories" ? (
              <T>
                Rewind chat to before this message. Your prompt and attachments return to the
                composer. “Revert repositories too” also undoes your own edits in this thread’s
                repository worktrees. Files in the project folder itself stay as they are.
              </T>
            ) : (
              <T>
                Rewind chat to before this message. Your prompt and attachments return to the
                composer. “Revert files too” also undoes your own edits.
              </T>
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="outline" />}>
            <T>Cancel</T>
          </AlertDialogClose>
          <Button
            variant="destructive-outline"
            data-rewind-option=""
            disabled={fileRestore === null}
            onClick={() => confirm(true)}
          >
            {fileRestore === "repositories" ? (
              <T>Revert repositories too</T>
            ) : (
              <T>Revert files too</T>
            )}
          </Button>
          <Button data-rewind-option="" onClick={() => confirm(false)}>
            <T>Revert and keep changes</T>
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}
