import { RegistryContext, useAtomValue } from "@effect/atom-react";
import type { FileDiffMetadata } from "@pierre/diffs";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";
import { T, msg, useGT, useMessages } from "gt-react";
import { Undo2Icon } from "lucide-react";
import { memo, type ReactNode, useContext } from "react";

import { requestConfirmDialog } from "~/confirmDialog";
import { useStableCallback } from "~/hooks/useStableCallback";
import { cn } from "~/lib/utils";
import { serverEnvironment } from "~/state/server";
import { vcsEnvironment } from "~/state/vcs";
import { buildFileDiffContentVersion } from "~/lib/diffRendering";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { toastManager } from "../ui/toast";
import { EMPTY_REVIEWED_FINGERPRINTS, useCustomDiffReviewStore } from "./customDiffReviewStore";

const FALSE_ATOM = Atom.make(false);

export function diffFileReviewFingerprint(
  fileDiff: FileDiffMetadata,
  fingerprint?: string,
): string | null {
  if (fingerprint) return `server:${fingerprint}`;
  const { prevObjectId, newObjectId, type, mode, prevMode } = fileDiff;
  const content = type === "deleted" ? prevObjectId : newObjectId;
  if (content && !/^0+$/.test(content)) {
    return JSON.stringify([type, prevObjectId, newObjectId, prevMode, mode]);
  }
  return fileDiff.hunks.length > 0 ? `h:${buildFileDiffContentVersion(fileDiff)}` : null;
}

export interface CustomDiffFileActionsHandle {
  readonly reviewScopeKey: string | null;
  readonly discardScopeKey: string;
  readonly canDiscard: boolean;
  readonly onToggleReviewed: (fileKey: string, fingerprint: string, reviewed: boolean) => void;
  readonly onDiscardFile: (
    fileKey: string,
    filePath: string,
    previousPath: string | undefined,
  ) => void;
}

export function useCustomDiffFileActions({
  collapseScopeKey,
  baseRef,
  environmentId,
  gitCwd,
  isUnstagedSelection,
  setDiffFileCollapsed,
  refreshDiffFromUserAction,
}: {
  readonly collapseScopeKey: string | null;
  readonly baseRef: string | null | undefined;
  readonly environmentId: EnvironmentId | null;
  readonly gitCwd: string | null | undefined;
  readonly isUnstagedSelection: boolean;
  readonly setDiffFileCollapsed: (fileKey: string, collapsed: boolean) => void;
  readonly refreshDiffFromUserAction: () => void;
}): CustomDiffFileActionsHandle {
  const reviewScopeKey =
    collapseScopeKey && JSON.stringify([collapseScopeKey, environmentId, gitCwd, baseRef]);
  const discardScopeKey = JSON.stringify([environmentId, gitCwd]);
  const messages = useMessages();
  const atomRegistry = useContext(RegistryContext);
  const canDiscardGitFileCapability = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) => config?.environment.capabilities.gitDiscardFile === true,
  );
  const canWriteSourceControl = useAtomValue(
    vcsEnvironment.discardFile?.permissionAtom(environmentId) ?? FALSE_ATOM,
  );

  const canDiscard =
    isUnstagedSelection &&
    environmentId !== null &&
    gitCwd != null &&
    canDiscardGitFileCapability &&
    canWriteSourceControl;

  const onToggleReviewed = useStableCallback(
    (fileKey: string, fingerprint: string, reviewed: boolean) => {
      if (!reviewScopeKey) return;
      useCustomDiffReviewStore
        .getState()
        .setFileReviewed(reviewScopeKey, fileKey, reviewed ? fingerprint : null);
      setDiffFileCollapsed(fileKey, reviewed);
    },
  );

  const onDiscardFile = useStableCallback(
    (fileKey: string, filePath: string, previousPath: string | undefined) => {
      const discardCommand = vcsEnvironment.discardFile;
      const key = `${discardScopeKey}:${filePath}`;
      const { discardingKeys, setDiscarding } = useCustomDiffReviewStore.getState();
      if (!discardCommand || environmentId === null || !gitCwd || discardingKeys.has(key)) {
        return;
      }
      const cwd = gitCwd;
      setDiscarding(key, true);
      void (async () => {
        const confirmed =
          (await requestConfirmDialog(
            messages(
              msg`Discard all uncommitted changes in ${{ path: filePath }}? Staged and unstaged edits will be reverted, and an untracked file will be deleted.`,
            ),
            {
              variant: "destructive",
            },
          )) ?? false;
        if (!confirmed) return;
        const result = await runAtomCommand(
          atomRegistry,
          discardCommand,
          {
            environmentId,
            input: {
              cwd,
              path: filePath,
              ...(previousPath && previousPath !== filePath ? { previousPath } : {}),
            },
          },
          { label: discardCommand.label, reportFailure: false, reportDefect: true },
        );
        if (result._tag === "Failure") {
          if (isAtomCommandInterrupted(result)) return;
          toastManager.add({
            type: "error",
            title: messages(msg("Failed to discard file changes")),
            description:
              thrownErrorMessage(squashAtomCommandFailure(result), messages) ??
              messages(msg("An error occurred.")),
          });
          return;
        }
        if (reviewScopeKey) {
          useCustomDiffReviewStore.getState().setFileReviewed(reviewScopeKey, fileKey, null);
        }
        refreshDiffFromUserAction();
        toastManager.add({
          type: "success",
          title: messages(msg`Discarded changes in ${{ path: filePath }}`),
        });
      })().finally(() => setDiscarding(key, false));
    },
  );

  return {
    reviewScopeKey,
    discardScopeKey,
    canDiscard,
    onToggleReviewed,
    onDiscardFile,
  };
}

export const CustomDiffReviewProgress = memo(function CustomDiffReviewProgress({
  reviewScopeKey,
  shownFileEntries,
  className,
}: {
  readonly reviewScopeKey: string | null;
  readonly shownFileEntries: ReadonlyArray<{
    readonly fileKey: string;
    readonly reviewFingerprint: string | null;
  }>;
  readonly className?: string | undefined;
}) {
  const gt = useGT();
  const storedReviewedFingerprints = useCustomDiffReviewStore((state) =>
    reviewScopeKey
      ? (state.reviewedFingerprintsByScopeKey[reviewScopeKey] ?? EMPTY_REVIEWED_FINGERPRINTS)
      : EMPTY_REVIEWED_FINGERPRINTS,
  );
  if (shownFileEntries.length === 0) return null;
  const reviewedCount = shownFileEntries.reduce(
    (count, { fileKey, reviewFingerprint }) =>
      count +
      (reviewFingerprint !== null && storedReviewedFingerprints[fileKey] === reviewFingerprint
        ? 1
        : 0),
    0,
  );
  if (reviewedCount === 0) return null;
  return (
    <span
      className={cn("mr-1 shrink-0 text-2xs tabular-nums text-muted-foreground", className)}
      data-testid="diff-reviewed-progress"
    >
      {gt`${{ reviewed: reviewedCount }}/${{ total: shownFileEntries.length }} viewed`}
    </span>
  );
});

export const DiffFileHeaderMetadata = memo(function DiffFileHeaderMetadata({
  filePath,
  previousPath,
  fileKey,
  fingerprint,
  stat,
  actions,
}: {
  readonly filePath: string;
  readonly previousPath: string | undefined;
  readonly fileKey: string;
  readonly fingerprint: string | null;
  readonly stat: ReactNode;
  readonly actions: CustomDiffFileActionsHandle;
}) {
  const gt = useGT();
  const savedFingerprint = useCustomDiffReviewStore((state) =>
    actions.reviewScopeKey
      ? state.reviewedFingerprintsByScopeKey[actions.reviewScopeKey]?.[fileKey]
      : undefined,
  );
  const isDiscarding = useCustomDiffReviewStore((state) =>
    state.discardingKeys.has(`${actions.discardScopeKey}:${filePath}`),
  );
  const reviewed = fingerprint !== null && savedFingerprint === fingerprint;
  const stale = savedFingerprint !== undefined && savedFingerprint !== fingerprint;
  return (
    <span className="flex items-center gap-2">
      {stat}
      {actions.canDiscard && (
        <SharedTooltipTrigger
          render={
            <Button
              type="button"
              size="icon-micro"
              variant="ghost"
              disabled={isDiscarding}
              aria-label={gt`Discard changes in ${{ path: filePath }}`}
              onClick={(event) => {
                event.stopPropagation();
                actions.onDiscardFile(fileKey, filePath, previousPath);
              }}
            />
          }
          label={gt`Discard file changes`}
          side="bottom"
        >
          <Undo2Icon className="size-3.5" />
        </SharedTooltipTrigger>
      )}
      <label
        data-viewed-toggle=""
        className="flex h-7 shrink-0 cursor-pointer select-none items-center gap-1.5 text-2xs text-muted-foreground"
        onClick={(event) => event.stopPropagation()}
      >
        <Checkbox
          disabled={fingerprint === null}
          aria-label={
            stale
              ? gt({ context: "file changed since viewed" })`Changed`
              : gt({ context: "file marked as viewed" })`Viewed`
          }
          checked={reviewed}
          onCheckedChange={(next) =>
            fingerprint !== null && actions.onToggleReviewed(fileKey, fingerprint, next === true)
          }
        />
        {stale ? (
          <SharedTooltipTrigger
            render={<span className="text-warning-foreground" />}
            label={gt`This file changed since you marked it viewed.`}
            side="bottom"
          >
            <T context="file changed since viewed">Changed</T>
          </SharedTooltipTrigger>
        ) : (
          <span className="@max-xs:hidden">
            <T context="file marked as viewed">Viewed</T>
          </span>
        )}
      </label>
    </span>
  );
});
