import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import type * as Path from "effect/Path";

import { GitCommandError, type GitDiscardFileInput } from "@t3tools/contracts/git";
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

const normalizeRepoRelativeDiscardPath = (rawPath: string, separator: string): string | null => {
  const normalized = separator === "\\" ? rawPath.replaceAll("\\", "/") : rawPath;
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
    segments.some(
      (segment) =>
        segment === "" || segment === "." || segment === ".." || segment.toLowerCase() === ".git",
    )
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
    const normalizedPath = normalizeRepoRelativeDiscardPath(input.path, path.sep);
    const normalizedPreviousPath =
      input.previousPath !== undefined && input.previousPath !== input.path
        ? normalizeRepoRelativeDiscardPath(input.previousPath, path.sep)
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

    const head = yield* executeGit(
      "GitVcsDriver.discardFile.hasHead",
      repoRoot,
      ["rev-parse", "--verify", "--quiet", "HEAD"],
      { timeoutMs: 5_000, allowNonZeroExit: true },
    );
    if (head.exitCode !== 0) {
      if (head.exitCode !== 1 || head.stderr.length > 0) {
        return yield* new GitCommandError({
          operation,
          command: "git rev-parse --verify HEAD",
          cwd: repoRoot,
          detail: "Unable to verify HEAD.",
        });
      }
      // A missing commit is expected only when HEAD still points to an unborn branch.
      yield* executeGit(
        "GitVcsDriver.discardFile.symbolicHead",
        repoRoot,
        ["symbolic-ref", "HEAD"],
        { timeoutMs: 5_000 },
      );
    }

    const isTrackedInHead = (filePath: string) =>
      head.exitCode === 0
        ? executeGit(
            "GitVcsDriver.discardFile.lsTree",
            repoRoot,
            ["--literal-pathspecs", "ls-tree", "-z", "--name-only", "HEAD", "--", filePath],
            { timeoutMs: 5_000 },
          ).pipe(Effect.map((result) => result.stdout.split("\0").includes(filePath)))
        : Effect.succeed(false);

    const targetInHead = yield* isTrackedInHead(normalizedPath);
    if (normalizedPreviousPath && (yield* isTrackedInHead(normalizedPreviousPath))) {
      yield* executeGit(
        "GitVcsDriver.discardFile.checkoutPrevious",
        repoRoot,
        ["--literal-pathspecs", "checkout", "HEAD", "--", normalizedPreviousPath],
        { timeoutMs: 10_000, fallbackErrorDetail: "git checkout failed for renamed source" },
      );
    }
    if (targetInHead) {
      yield* executeGit(
        "GitVcsDriver.discardFile.checkout",
        repoRoot,
        ["--literal-pathspecs", "checkout", "HEAD", "--", normalizedPath],
        { timeoutMs: 10_000, fallbackErrorDetail: "git checkout failed" },
      );
    } else {
      yield* executeGit(
        "GitVcsDriver.discardFile.unstage",
        repoRoot,
        ["--literal-pathspecs", "rm", "--cached", "--ignore-unmatch", "-f", "--", normalizedPath],
        { timeoutMs: 10_000 },
      );
      const resolveParent = fileSystem.realPath(path.dirname(resolvedTarget)).pipe(
        Effect.catchIf(
          (cause) => cause.reason._tag === "NotFound",
          () => Effect.succeed(null),
        ),
      );
      const [realRoot, realParent] = yield* Effect.all([
        fileSystem.realPath(repoRoot),
        resolveParent,
      ]).pipe(
        Effect.mapError(
          (cause) =>
            new GitCommandError({
              operation,
              command: "realpath",
              cwd: repoRoot,
              detail: "Unable to resolve the untracked file's parent directory.",
              cause,
            }),
        ),
      );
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
  });
