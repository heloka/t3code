import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as ServerConfig from "../config.ts";
import { makeGitDiscardFile } from "./gitDiscardFile.ts";
import * as GitVcsDriver from "./GitVcsDriver.ts";

const layerServerConfig = ServerConfig.layerTest(process.cwd(), {
  prefix: "t3-git-discard-file-test-",
});
const layerTest = GitVcsDriver.layer.pipe(
  Layer.provideMerge(layerServerConfig),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

const git = Effect.fn("gitDiscardFileTest.git")(function* (
  cwd: string,
  args: ReadonlyArray<string>,
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const child = yield* spawner.spawn(
    ChildProcess.make("git", [...args], {
      cwd,
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "Test",
        GIT_AUTHOR_EMAIL: "test@example.com",
        GIT_COMMITTER_NAME: "Test",
        GIT_COMMITTER_EMAIL: "test@example.com",
      },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    }),
  );
  const [stdout, exitCode] = yield* Effect.all(
    [child.stdout.pipe(Stream.decodeText(), Stream.mkString), child.exitCode],
    { concurrency: 2 },
  );
  if (exitCode !== 0) {
    return yield* Effect.die(new Error(`git ${args.join(" ")} failed with ${exitCode}`));
  }
  return stdout;
}, Effect.scoped);

it.layer(layerTest)("gitDiscardFile", (it) => {
  it.effect(
    "reverts modified/staged/renamed files, removes untracked files, and rejects traversal",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "t3-discard-file-" });
        const driver = yield* GitVcsDriver.GitVcsDriver;

        yield* git(cwd, ["init", "-b", "main"]);
        const trackedPath = pathService.join(cwd, "README.md");
        yield* fs.writeFileString(trackedPath, "hello\n");
        yield* git(cwd, ["add", "README.md"]);
        yield* git(cwd, ["commit", "-m", "initial"]);

        const originalContent = yield* fs.readFileString(trackedPath);
        yield* fs.writeFileString(trackedPath, "staged edit\n");
        yield* git(cwd, ["add", "README.md"]);
        yield* fs.writeFileString(trackedPath, "unstaged edit\n");
        yield* driver.discardFile({ cwd, path: "README.md" });
        assert.equal(yield* fs.readFileString(trackedPath), originalContent);
        assert.equal(yield* git(cwd, ["status", "--porcelain", "--", "README.md"]), "");

        const untrackedPath = pathService.join(cwd, "scratch.txt");
        yield* fs.writeFileString(untrackedPath, "temp\n");
        yield* driver.discardFile({ cwd, path: "scratch.txt" });
        assert.equal(yield* fs.exists(untrackedPath), false);

        yield* git(cwd, ["mv", "README.md", "RENAMED.md"]);
        yield* driver.discardFile({ cwd, path: "RENAMED.md", previousPath: "README.md" });
        assert.equal(yield* fs.exists(pathService.join(cwd, "RENAMED.md")), false);
        assert.equal(yield* fs.readFileString(trackedPath), originalContent);
        assert.equal(yield* git(cwd, ["status", "--porcelain"]), "");

        if (pathService.sep === "/") {
          yield* fs.writeFileString(trackedPath, "keep my changes");
          for (const name of [":README.md", "dir\\file", "a:file"]) {
            const literal = pathService.join(cwd, name);
            yield* fs.writeFileString(literal, "discard");
            yield* driver.discardFile({ cwd, path: name });
            assert.isFalse(yield* fs.exists(literal));
          }
          assert.equal(yield* fs.readFileString(trackedPath), "keep my changes");
        }

        const traversal = yield* Effect.exit(driver.discardFile({ cwd, path: "../outside.txt" }));
        assert.equal(traversal._tag, "Failure");
        const gitDir = yield* Effect.exit(driver.discardFile({ cwd, path: ".git/config" }));
        assert.equal(gitDir._tag, "Failure");
      }),
  );

  it.effect("rejects directories, gitlinks and index subtrees before changing any file", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const cwd = yield* fs.makeTempDirectoryScoped();
      const driver = yield* GitVcsDriver.GitVcsDriver;
      yield* git(cwd, ["init", "-b", "main"]);
      const dir = path.join(cwd, "dir");
      const leaf = path.join(dir, "file");
      yield* fs.makeDirectory(dir);
      yield* fs.writeFileString(leaf, "tracked");
      yield* git(cwd, ["add", "."]);
      yield* git(cwd, ["commit", "-m", "tree"]);
      yield* fs.writeFileString(leaf, "keep me");
      yield* Effect.flip(driver.discardFile({ cwd, path: "dir" }));
      assert.equal(yield* fs.readFileString(leaf), "keep me");
      yield* fs.remove(dir, { recursive: true });
      yield* Effect.flip(driver.discardFile({ cwd, path: "dir" }));
      assert.isFalse(yield* fs.exists(dir));
      yield* git(cwd, [
        "update-index",
        "--add",
        "--cacheinfo",
        "160000",
        (yield* git(cwd, ["rev-parse", "HEAD"])).trim(),
        "module",
      ]);
      yield* git(cwd, ["commit", "-m", "gitlink"]);
      yield* Effect.flip(driver.discardFile({ cwd, path: "module" }));
      yield* fs.makeDirectory(path.join(cwd, "added"));
      yield* fs.writeFileString(path.join(cwd, "added", "file"), "new");
      yield* git(cwd, ["add", "added"]);
      yield* fs.remove(path.join(cwd, "added"), { recursive: true });
      const index = yield* git(cwd, ["ls-files", "--stage"]);
      yield* Effect.flip(driver.discardFile({ cwd, path: "added" }));
      assert.equal(yield* git(cwd, ["ls-files", "--stage"]), index);
    }),
  );

  it.effect("keeps a staged parent file and never follows a replacement symlink", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const cwd = yield* fs.makeTempDirectoryScoped();
      const driver = yield* GitVcsDriver.GitVcsDriver;
      yield* git(cwd, ["init", "-b", "main"]);
      const dir = path.join(cwd, "dir");
      yield* fs.makeDirectory(dir);
      yield* fs.writeFileString(path.join(dir, "file"), "original");
      yield* git(cwd, ["add", "."]);
      yield* git(cwd, ["commit", "-m", "initial"]);
      yield* git(cwd, ["rm", "-r", "dir"]);
      yield* fs.writeFileString(dir, "staged parent");
      yield* git(cwd, ["add", "dir"]);
      yield* fs.remove(dir);
      const input = { cwd, path: "dir/file" };
      yield* Effect.flip(driver.discardFile(input));
      assert.equal(yield* git(cwd, ["show", ":dir"]), "staged parent");
      if (path.sep === "/") {
        const external = yield* fs.makeTempDirectoryScoped();
        yield* fs.writeFileString(path.join(external, "file"), "external");
        yield* fs.symlink(external, dir);
        yield* Effect.flip(driver.discardFile(input));
        assert.equal(yield* fs.readFileString(path.join(external, "file")), "external");
        assert.equal(yield* git(cwd, ["show", ":dir"]), "staged parent");
      }
    }),
  );

  it.effect("refuses a case-only rename when both names resolve to the same file", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const cwd = yield* fs.makeTempDirectoryScoped();
      const driver = yield* GitVcsDriver.GitVcsDriver;
      yield* git(cwd, ["init", "-b", "main"]);
      const source = path.join(cwd, "old");
      const destination = path.join(cwd, "OLD");
      yield* fs.writeFileString(source, "original");
      yield* git(cwd, ["add", "old"]);
      yield* git(cwd, ["commit", "-m", "initial"]);
      yield* git(cwd, ["mv", "old", "temporary"]);
      yield* git(cwd, ["mv", "temporary", "OLD"]);
      if (!(yield* fs.exists(source))) yield* fs.link(destination, source);
      yield* fs.writeFileString(destination, "unsaved");
      const index = yield* git(cwd, ["ls-files", "--stage"]);
      yield* Effect.flip(driver.discardFile({ cwd, path: "OLD", previousPath: "old" }));
      assert.equal(yield* fs.readFileString(source), "unsaved");
      assert.equal(yield* fs.readFileString(destination), "unsaved");
      assert.equal(yield* git(cwd, ["ls-files", "--stage"]), index);
    }),
  );

  it.effect(
    "rejects stale rename sources and unrelated destinations without changing the index",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const cwd = yield* fs.makeTempDirectoryScoped();
        const driver = yield* GitVcsDriver.GitVcsDriver;
        yield* git(cwd, ["init", "-b", "main"]);
        const source = path.join(cwd, "old");
        const destination = path.join(cwd, "new");
        yield* fs.writeFileString(source, "original");
        yield* git(cwd, ["add", "old"]);
        yield* git(cwd, ["commit", "-m", "initial"]);
        yield* git(cwd, ["mv", "old", "new"]);
        const rename = { cwd, path: "new", previousPath: "old" };
        yield* fs.writeFileString(source, "independent");
        yield* fs.writeFileString(destination, "edited");
        const index = yield* git(cwd, ["ls-files", "--stage"]);
        yield* Effect.flip(driver.discardFile(rename));
        assert.equal(yield* fs.readFileString(source), "independent");
        assert.equal(yield* fs.readFileString(destination), "edited");
        assert.equal(yield* git(cwd, ["ls-files", "--stage"]), index);
        yield* fs.remove(source);
        yield* fs.writeFileString(path.join(cwd, "other"), "unrelated");
        yield* git(cwd, ["add", "other"]);
        yield* Effect.flip(driver.discardFile({ ...rename, path: "other" }));
        assert.equal(yield* fs.readFileString(path.join(cwd, "other")), "unrelated");
        assert.isFalse(yield* fs.exists(source));
      }),
  );

  it.effect(
    "refuses ignored files and a stale untracked spelling even if the filesystem resolves it",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const driver = yield* GitVcsDriver.GitVcsDriver;
        const cwd = yield* fs.makeTempDirectoryScoped();
        yield* git(cwd, ["init", "-b", "main"]);
        const actual = path.join(cwd, "OLD.txt");
        const stale = path.join(cwd, "old.txt");
        yield* fs.writeFileString(actual, "preserve");
        const discard = makeGitDiscardFile({
          path,
          executeGit: (operation, cwd, args, options) =>
            driver.execute({ operation, cwd, args, ...options }),
          fileSystem: {
            ...fs,
            lstat: (file) => fs.lstat(file === stale ? actual : file),
            remove: (file, options) => fs.remove(file === stale ? actual : file, options),
          },
        });
        yield* Effect.flip(discard({ cwd, path: "old.txt" }));
        yield* fs.writeFileString(path.join(cwd, ".gitignore"), "OLD.txt\n");
        yield* Effect.flip(driver.discardFile({ cwd, path: "OLD.txt" }));
        assert.equal(yield* fs.readFileString(actual), "preserve");
      }),
  );

  it.effect("restores the exact staged mode and blob if worktree deletion fails", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const driver = yield* GitVcsDriver.GitVcsDriver;
      const cwd = yield* fs.makeTempDirectoryScoped();
      yield* git(cwd, ["init", "-b", "main"]);
      const name = path.sep === "/" ? "added\tfile\n.txt" : "added.txt";
      const file = path.join(cwd, name);
      yield* fs.writeFileString(file, "staged version");
      yield* git(cwd, ["add", "--chmod=+x", "--", name]);
      const before = yield* git(cwd, ["ls-files", "-z", "--stage"]);
      yield* fs.writeFileString(file, "independent edit");
      let attempted = false;
      const discard = makeGitDiscardFile({
        path,
        executeGit: (operation, cwd, args, options) =>
          driver.execute({ operation, cwd, args, ...options }),
        fileSystem: {
          ...fs,
          remove: () => {
            attempted = true;
            return Effect.fail(
              PlatformError.systemError({
                _tag: "PermissionDenied",
                module: "FileSystem",
                method: "remove",
              }),
            );
          },
        },
      });
      yield* Effect.flip(discard({ cwd, path: name }));
      assert.isTrue(attempted);
      assert.equal(yield* git(cwd, ["ls-files", "-z", "--stage"]), before);
      assert.equal(yield* fs.readFileString(file), "independent edit");
    }),
  );

  it.effect("rechecks the parent after unstaging and rejects a redirected destination", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      if (path.sep !== "/") return;
      const driver = yield* GitVcsDriver.GitVcsDriver;
      const cwd = yield* fs.makeTempDirectoryScoped();
      const external = yield* fs.makeTempDirectoryScoped();
      const dir = path.join(cwd, "dir");
      yield* git(cwd, ["init", "-b", "main"]);
      yield* fs.makeDirectory(dir);
      yield* fs.writeFileString(path.join(dir, "file"), "staged");
      yield* git(cwd, ["add", "dir/file"]);
      const before = yield* git(cwd, ["ls-files", "--stage"]);
      const discard = makeGitDiscardFile({
        path,
        fileSystem: fs,
        executeGit: (operation, root, args, options) =>
          driver.execute({ operation, cwd: root, args, ...options }).pipe(
            Effect.tap(() =>
              args.includes("rm")
                ? Effect.gen(function* () {
                    yield* fs.rename(path.join(dir, "file"), path.join(external, "file"));
                    yield* fs.remove(dir, { recursive: true });
                    yield* fs.symlink(external, dir);
                  }).pipe(Effect.orDie)
                : Effect.void,
            ),
          ),
      });
      yield* Effect.flip(discard({ cwd, path: "dir/file" }));
      assert.equal(yield* fs.readFileString(path.join(external, "file")), "staged");
      assert.equal(yield* git(cwd, ["ls-files", "--stage"]), before);
    }),
  );

  it.effect("restores a deep deleted file without scanning its large top-level directory", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const driver = yield* GitVcsDriver.GitVcsDriver;
      const cwd = yield* fs.makeTempDirectoryScoped();
      yield* git(cwd, ["init", "-b", "main"]);
      const name = "top/deep/sub/file.txt";
      const file = path.join(cwd, name);
      yield* fs.makeDirectory(path.dirname(file), { recursive: true });
      yield* fs.writeFileString(file, "restore");
      yield* git(cwd, ["add", name]);
      yield* git(cwd, ["commit", "-m", "initial"]);
      yield* git(cwd, ["rm", name]);
      const oid = (yield* git(cwd, ["rev-parse", `HEAD:${name}`])).trim();
      const prefix = "top/" + "a".repeat(200);
      // One index write creates over 1 MiB of sibling names without materializing any files.
      yield* driver.execute({
        operation: "seed-siblings",
        cwd,
        args: ["update-index", "-z", "--index-info"],
        stdin: Array.from({ length: 5200 }, (_, i) => `100644 ${oid}\t${prefix}-${i}\0`).join(""),
      });
      yield* driver.discardFile({ cwd, path: name });
      assert.equal(yield* fs.readFileString(file), "restore");
    }),
  );

  it.effect("discards new files before the first commit and keeps them on Git failures", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const cwd = yield* fs.makeTempDirectoryScoped();
      const driver = yield* GitVcsDriver.GitVcsDriver;
      yield* git(cwd, ["init", "-b", "main"]);
      const file = path.join(cwd, "new.txt");
      const input = { cwd, path: "new.txt" };
      yield* fs.writeFileString(file, "untracked");
      yield* driver.discardFile(input);
      assert.isFalse(yield* fs.exists(file));
      yield* fs.writeFileString(file, "staged");
      yield* git(cwd, ["add", "new.txt"]);
      const lock = path.join(cwd, ".git", "index.lock");
      yield* fs.writeFileString(lock, "");
      yield* Effect.flip(driver.discardFile(input));
      assert.equal(yield* fs.readFileString(file), "staged");
      yield* fs.remove(lock);
      yield* driver.discardFile(input);
      assert.isFalse(yield* fs.exists(file));
      assert.equal(yield* git(cwd, ["ls-files"]), "");

      yield* fs.writeFileString(file, "keep");
      yield* fs.writeFileString(path.join(cwd, ".git", "HEAD"), "1".repeat(40) + "\n");
      yield* Effect.flip(driver.discardFile(input));
      assert.equal(yield* fs.readFileString(file), "keep");
    }),
  );
});
