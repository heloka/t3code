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
    (separator === "\\" && /^[A-Za-z]:/.test(normalized))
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
      input.previousPath === undefined
        ? undefined
        : normalizeRepoRelativeDiscardPath(input.previousPath, path.sep);
    if (
      normalizedPath === null ||
      normalizedPreviousPath === null ||
      normalizedPreviousPath === normalizedPath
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
    const invalid = (detail: string, cause?: unknown) =>
      new GitCommandError({ operation, command: "git discardFile", cwd: repoRoot, detail, cause });
    const refresh = () => invalid("File state has changed. Refresh the diff and try again.");
    const inspect = Effect.fn("GitVcsDriver.discardFile.inspect")(function* (file: string) {
      const parts = file.split("/");
      let current = repoRoot;
      // Never traverse a symlink, including a dangling link hiding a missing parent.
      for (const [index, part] of parts.entries()) {
        current = path.join(current, part);
        const info = yield* fileSystem.lstat(current).pipe(
          Effect.catchIf(
            (error) => error.reason._tag === "NotFound",
            () => Effect.succeed(null),
          ),
          Effect.mapError((cause) => invalid("Unable to inspect the worktree path.", cause)),
        );
        if (info === null) return false;
        if (index === parts.length - 1) {
          if (info.type !== "File" && info.type !== "SymbolicLink") return yield* refresh();
        } else if (info.type !== "Directory") return yield* refresh();
      }
      return true;
    });
    const exists = yield* inspect(normalizedPath);
    if (normalizedPreviousPath && (yield* inspect(normalizedPreviousPath))) return yield* refresh();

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

    const readGitPaths = Effect.fn("GitVcsDriver.discardFile.readPaths")(function* (
      args: readonly string[],
    ) {
      const result = yield* executeGit(operation, repoRoot, ["--literal-pathspecs", ...args], {
        timeoutMs: 10_000,
      });
      if (result.stdoutTruncated || (result.stdout && !result.stdout.endsWith("\0")))
        return yield* refresh();
      return result.stdout.split("\0").slice(0, -1);
    });
    const revision = head.exitCode === 0 ? head.stdout.trim() : null;
    const checkFile = Effect.fn("GitVcsDriver.discardFile.checkFile")(function* (file: string) {
      const tree = revision ? yield* readGitPaths(["ls-tree", "-z", revision, "--", file]) : [];
      const index = yield* readGitPaths(["ls-files", "--stage", "-z", "--", file]);
      // A literal pathspec still selects a whole subtree. Only a single exact blob is safe.
      for (const entry of tree) {
        const tab = entry.indexOf("\t");
        if (
          tab < 0 ||
          entry.slice(0, tab).split(" ")[1] !== "blob" ||
          entry.slice(tab + 1) !== file
        ) {
          return yield* refresh();
        }
      }
      for (const entry of index) {
        const tab = entry.indexOf("\t");
        if (
          tab < 0 ||
          !/^(100644|100755|120000) [0-9a-f]+ 0$/.test(entry.slice(0, tab)) ||
          entry.slice(tab + 1) !== file
        ) {
          return yield* refresh();
        }
      }
      if (tree.length > 1 || index.length > 1) return yield* refresh();
      if (tree.length && !index.length && file.includes("/")) {
        // Restoring a deleted leaf can silently unstage an added file at any ancestor,
        // even when that file has already been removed from the worktree.
        const prefix = file.slice(0, file.indexOf("/"));
        const paths = yield* readGitPaths(["ls-files", "-z", "--", prefix]);
        if (paths.some((name) => file.startsWith(name + "/"))) return yield* refresh();
      }
      return { tracked: tree.length === 1, indexed: index.length === 1 };
    });
    const target = yield* checkFile(normalizedPath);
    if (normalizedPreviousPath) {
      const source = yield* checkFile(normalizedPreviousPath);
      if (
        !revision ||
        !exists ||
        target.tracked ||
        !target.indexed ||
        !source.tracked ||
        source.indexed
      ) {
        return yield* refresh();
      }
      const renames = yield* readGitPaths([
        "diff",
        "--cached",
        "--name-status",
        "-z",
        "--find-renames",
        "--diff-filter=R",
        revision,
        "--",
      ]);
      const matches = renames.some(
        (status, i) =>
          i % 3 === 0 &&
          /^R\d+$/.test(status) &&
          renames[i + 1] === normalizedPreviousPath &&
          renames[i + 2] === normalizedPath,
      );
      if (!matches) return yield* refresh();
      // One Git operation restores the source and removes the indexed destination.
      yield* executeGit(
        operation,
        repoRoot,
        [
          "--literal-pathspecs",
          "restore",
          "--source",
          revision,
          "--staged",
          "--worktree",
          "--",
          normalizedPreviousPath,
          normalizedPath,
        ],
        { timeoutMs: 10_000 },
      );
    } else if (target.tracked && revision) {
      yield* executeGit(
        operation,
        repoRoot,
        ["--literal-pathspecs", "checkout", revision, "--", normalizedPath],
        { timeoutMs: 10_000 },
      );
    } else {
      yield* executeGit(
        operation,
        repoRoot,
        ["--literal-pathspecs", "rm", "--cached", "--ignore-unmatch", "-f", "--", normalizedPath],
        { timeoutMs: 10_000 },
      );
      if (exists) {
        yield* fileSystem
          .remove(path.join(repoRoot, normalizedPath))
          .pipe(Effect.mapError((cause) => invalid("Failed to remove untracked file.", cause)));
      }
    }
  });
