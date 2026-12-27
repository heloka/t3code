import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import type * as Path from "effect/Path";

import { GitCommandError, type GitDiscardFileInput } from "@t3tools/contracts";
import type * as GitVcsDriver from "./GitVcsDriver.ts";

export interface GitDiscardFileDeps {
  readonly executeGit: (
    operation: string,
    cwd: string,
    args: readonly string[],
    options?: {
      readonly timeoutMs?: number;
      readonly allowNonZeroExit?: boolean;
      readonly fallbackErrorDetail?: string;
    },
  ) => Effect.Effect<GitVcsDriver.ExecuteGitResult, GitCommandError>;
  readonly fileSystem: FileSystem.FileSystem;
  readonly path: Path.Path;
}

const normalizeRepoRelativeDiscardPath = (rawPath: string): string | null => {
  const normalized = rawPath.replaceAll("\\", "/");
  if (
    normalized.length === 0 ||
    normalized.includes("\0") ||
    normalized.startsWith("/") ||
    /^[A-Za-z]:/.test(normalized)
  ) {
    return null;
  }
  const segments = normalized.split("/");
  if (
    segments.some((segment) => segment === "" || segment === "." || segment === "..") ||
    segments[0] === ".git"
  ) {
    return null;
  }
  return normalized;
};

export const makeGitDiscardFile = ({
  executeGit,
  fileSystem,
  path,
}: GitDiscardFileDeps): GitVcsDriver.GitVcsDriver["Service"]["discardFile"] =>
  Effect.fn("GitVcsDriver.discardFile")(function* (input: GitDiscardFileInput) {
    const operation = "GitVcsDriver.discardFile";
    const normalizedPath = normalizeRepoRelativeDiscardPath(input.path);
    const normalizedPreviousPath =
      input.previousPath !== undefined && input.previousPath !== input.path
        ? normalizeRepoRelativeDiscardPath(input.previousPath)
        : undefined;
    if (
      normalizedPath === null ||
      (input.previousPath !== undefined &&
        input.previousPath !== input.path &&
        normalizedPreviousPath === null)
    ) {
      return yield* new GitCommandError({
        operation,
        command: "git discardFile",
        cwd: input.cwd,
        detail: "Path must be a repository-relative file path.",
      });
    }

    const topLevelResult = yield* executeGit(
      "GitVcsDriver.discardFile.topLevel",
      input.cwd,
      ["rev-parse", "--show-toplevel"],
      { timeoutMs: 5_000, fallbackErrorDetail: "Unable to resolve repository root." },
    );
    const repoRoot = topLevelResult.stdout.replace(/\r?\n$/, "");
    const resolvedTarget = path.resolve(repoRoot, normalizedPath);
    const relativeToRoot = path.relative(repoRoot, resolvedTarget);
    if (
      relativeToRoot.length === 0 ||
      relativeToRoot === ".." ||
      relativeToRoot.startsWith(`..${path.sep}`) ||
      path.isAbsolute(relativeToRoot)
    ) {
      return yield* new GitCommandError({
        operation,
        command: "git discardFile",
        cwd: input.cwd,
        detail: "Path escapes the repository root.",
      });
    }

    const hasHead = yield* executeGit(
      "GitVcsDriver.discardFile.hasHead",
      repoRoot,
      ["rev-parse", "--verify", "--quiet", "HEAD"],
      { timeoutMs: 5_000, allowNonZeroExit: true },
    ).pipe(Effect.map((result) => result.exitCode === 0));

    const isTrackedInHead = (filePath: string) =>
      hasHead
        ? executeGit(
            "GitVcsDriver.discardFile.lsTree",
            repoRoot,
            ["ls-tree", "-z", "HEAD", "--", filePath],
            { timeoutMs: 5_000, allowNonZeroExit: true },
          ).pipe(Effect.map((result) => result.exitCode === 0 && result.stdout.length > 0))
        : Effect.succeed(false);

    const targetInHead = yield* isTrackedInHead(normalizedPath);
    if (targetInHead) {
      yield* executeGit(
        "GitVcsDriver.discardFile.checkout",
        repoRoot,
        ["checkout", "HEAD", "--", normalizedPath],
        { timeoutMs: 10_000, fallbackErrorDetail: "git checkout failed" },
      );
    } else {
      yield* executeGit(
        "GitVcsDriver.discardFile.unstage",
        repoRoot,
        ["rm", "--cached", "--ignore-unmatch", "-f", "--", normalizedPath],
        { timeoutMs: 10_000, allowNonZeroExit: true },
      );
      const [realRoot, realParent] = yield* Effect.all([
        fileSystem.realPath(repoRoot).pipe(Effect.orElseSucceed(() => repoRoot)),
        fileSystem.realPath(path.dirname(resolvedTarget)).pipe(Effect.orElseSucceed(() => null)),
      ]);
      if (realParent !== null) {
        const parentRel = path.relative(realRoot, realParent);
        const parentInsideRoot =
          parentRel === "" ||
          (parentRel !== ".." &&
            !parentRel.startsWith(`..${path.sep}`) &&
            !path.isAbsolute(parentRel));
        if (!parentInsideRoot) {
          return yield* new GitCommandError({
            operation,
            command: "git discardFile",
            cwd: input.cwd,
            detail: "Target parent resolves outside the repository root.",
          });
        }
        yield* fileSystem.remove(resolvedTarget, { force: true }).pipe(
          Effect.mapError(
            (cause) =>
              new GitCommandError({
                operation,
                command: "remove untracked file",
                cwd: repoRoot,
                detail: "Failed to remove untracked file.",
                cause,
              }),
          ),
        );
      }
    }

    if (normalizedPreviousPath) {
      const previousInHead = yield* isTrackedInHead(normalizedPreviousPath);
      if (previousInHead) {
        yield* executeGit(
          "GitVcsDriver.discardFile.checkoutPrevious",
          repoRoot,
          ["checkout", "HEAD", "--", normalizedPreviousPath],
          { timeoutMs: 10_000, fallbackErrorDetail: "git checkout failed for renamed source" },
        );
      }
    }
  });
