import { assert, it } from "@effect/vitest";
import * as FeatureFlags from "@t3tools/shared/FeatureFlags";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as SourceControlRateLimit from "@t3tools/source-control-core/server/SourceControlRateLimit";
import { recognizeRemoteWith } from "@t3tools/source-control-core/shared/definition";
import * as TestHost from "@t3tools/source-control-testing/TestSourceControlHost";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import { definition } from "../shared/definition.ts";
import { driver } from "./driver.ts";

const repository = "org/project";
const target = { cwd: "/checkout", host: "gitcode.com", repository, number: 7 };
const pull = {
  number: 7,
  title: "Update the kernel",
  state: "open",
  created_at: "2026-10-02T18:00:00+08:00",
  updated_at: "2026-10-02T18:00:00+08:00",
  body: "A change.",
  draft: false,
  user: { login: "alice" },
  added_lines: 3,
  removed_lines: 1,
  head: { ref: "feature", repo: { full_name: "alice/project" } },
  base: { ref: "master" },
};

it("recognizes GitCode HTTPS and SSH checkouts and both PR URL forms", () => {
  assert.equal(
    recognizeRemoteWith(definition, "https://gitcode.com/org/project.git")?.kind,
    "gitcode",
  );
  assert.equal(recognizeRemoteWith(definition, "git@gitcode.com:org/project.git")?.kind, "gitcode");
  assert.equal(
    recognizeRemoteWith(definition, "git@gitcode.com.example.org:org/project.git"),
    null,
  );
  for (const route of ["pulls", "merge_requests"]) {
    const link = definition.parseChangeRequestUrl(
      new URL(`https://gitcode.com/${repository}/${route}/7`),
    );
    assert.equal(link?.repository, repository);
    assert.equal(link?.number, 7);
  }
});

it.effect("uses the Git credential helper and browses paged GitCode requests and diffs", () => {
  const http = HttpClient.make((request, url, _signal, fiber) => {
    assert.equal(url.origin, "https://api.gitcode.com");
    assert.equal(request.headers.authorization, "Bearer fixture-token");
    assert.equal(
      Context.getOrUndefined(fiber.context, FetchHttpClient.RequestInit)?.redirect,
      "error",
    );
    assert.isFalse(url.searchParams.has("access_token"));
    const path = url.pathname.slice("/api/v5".length);
    const data =
      path === "/user"
        ? { login: "alice" }
        : path.endsWith("/files")
          ? [
              {
                filename: "new file.txt",
                patch: {
                  old_path: "new file.txt",
                  new_path: "new file.txt",
                  new_file: true,
                  diff: "@@ -0,0 +1 @@\n+hello  \n",
                },
              },
            ]
          : path.endsWith("/pulls/7")
            ? pull
            : url.searchParams.get("head") === "feature"
              ? [pull]
              : url.searchParams.get("page") === "1"
                ? [pull]
                : [];
    return Effect.succeed(HttpClientResponse.fromWeb(request, Response.json(data)));
  });
  return Effect.gen(function* () {
    const built = yield* driver.make;
    const api = built.pullRequests!;
    const viewer = yield* api.getViewer(target);
    const input = {
      ...target,
      state: "open" as const,
      involvement: "all" as const,
      limit: 1,
      viewer,
    };
    const page = yield* api.listChangeRequests(input);
    assert.equal(page.resumeAfter, "2:1");
    assert.equal(page.items[0]?.updatedAt, "2026-10-02T10:00:00.000Z");
    assert.deepEqual(
      (yield* api.listChangeRequests({
        ...input,
        cursor: {
          updatedBefore: page.items[0]!.updatedAt,
          delivered: 1,
          resumeAfter: page.resumeAfter!,
        },
      })).items,
      [],
    );
    const detail = yield* api.getChangeRequest(target);
    assert.equal(detail.body, pull.body);
    assert.equal(detail.changedFiles, 1);
    assert.include((yield* api.getDiff(target)).patch, "+++ b/new file.txt");
    assert.include((yield* api.getDiff(target)).patch, "+hello  \n");
    const branchRequests = yield* built.sourceControl.listChangeRequests({
      cwd: target.cwd,
      context: {
        provider: { kind: definition.kind, name: definition.label, baseUrl: "https://gitcode.com" },
        remoteName: "upstream",
        remoteUrl: "git@gitcode.com:org/project.git",
      },
      state: "open",
      headSelector: "alice:feature",
    });
    assert.equal(branchRequests[0]?.headRepositoryNameWithOwner, "alice/project");
  }).pipe(
    Effect.scoped,
    Effect.provide(
      Layer.mergeAll(
        TestHost.layer({
          process: {
            run: (input) => {
              assert.equal(input.command, "git");
              assert.equal(input.stdin, "protocol=https\nhost=gitcode.com\n\n");
              return Effect.succeed(
                TestHost.processOutput("username=alice\npassword=fixture-token\n"),
              );
            },
          },
        }),
        Layer.succeed(HttpClient.HttpClient, http),
        Layer.succeed(HostProcess.Environment, {}),
        Layer.succeed(HostProcess.HomeDirectory, "/server-home"),
        Digest.layerWebCrypto,
        SourceControlRateLimit.layer,
        FileSystem.layerNoop({}),
        FeatureFlags.layerTest(),
      ),
    ),
  );
});
