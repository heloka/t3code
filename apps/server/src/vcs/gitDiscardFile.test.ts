import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as ServerConfig from "../config.ts";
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
          for (const name of [":README.md", "dir\\file"]) {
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
