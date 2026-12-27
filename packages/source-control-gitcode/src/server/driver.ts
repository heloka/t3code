import {
  resolvePullRequestAuthorFilter,
  type PullRequestActor,
  type PullRequestCapabilities,
  type PullRequestViewerPermissions,
} from "@t3tools/contracts/pullRequest";
import { SourceControlProviderError, type ChangeRequest } from "@t3tools/contracts/sourceControl";
import { isSshRemoteUrl } from "@t3tools/shared/sourceControl";
import { parseUrl } from "@t3tools/shared/url";
import { defineSourceControlDriver } from "@t3tools/source-control-core/server/driver";
import { providerAuth } from "@t3tools/source-control-core/server/discovery";
import type {
  ProviderChangeRequest,
  ProviderRepositoryRef,
  PullRequestProviderApi,
} from "@t3tools/source-control-core/server/PullRequestProvider";
import * as SourceControlHost from "@t3tools/source-control-core/server/SourceControlHost";
import * as Source from "@t3tools/source-control-core/server/SourceControlProvider";
import { parseGitRemoteHost } from "@t3tools/source-control-core/shared/definition";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { definition, host, parsePullRequestUrl } from "../shared/definition.ts";
import * as Api from "./GitCodeApi.ts";
import * as Json from "./gitCodeJson.ts";

const permissions: PullRequestViewerPermissions = {
  actions: [],
  comment: false,
  resolve: false,
  verdicts: [],
  requestReviewers: false,
};
const capabilities: PullRequestCapabilities = {
  diff: true,
  comment: false,
  actions: [],
  mergeMethods: [],
  search: false,
  review: { inlineComment: false, reply: false, resolve: false, verdicts: [] },
  reviewers: { request: false, listCandidates: false, searchCandidates: false },
};

type Pull = typeof Json.pull.Type;
function actor(user: typeof Json.actor.Type | null | undefined): PullRequestActor | null {
  return user
    ? { login: user.login, name: user.name ?? null, avatarUrl: user.avatar_url ?? null }
    : null;
}
function time(value: string): string {
  return Option.match(DateTime.make(value), { onNone: () => value, onSome: DateTime.formatIso });
}
function count(value: string | number | null | undefined) {
  const parsed = Number(value ?? 0);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0;
}
function toRow(pull: Pull, repository: string): ProviderChangeRequest {
  return {
    number: pull.number,
    title: pull.title,
    url: `https://${host}/${repository}/merge_requests/${pull.number}`,
    author: actor(pull.user),
    headBranch: pull.head.ref,
    headRepositoryNameWithOwner: pull.head.repo?.full_name ?? null,
    baseBranch: pull.base.ref,
    state:
      pull.merged_at || pull.state === "merged"
        ? "merged"
        : pull.state === "closed"
          ? "closed"
          : "open",
    isDraft: pull.draft ?? false,
    mergeability: "unknown",
    additions: count(pull.added_lines),
    deletions: count(pull.removed_lines),
    createdAt: time(pull.created_at),
    updatedAt: time(pull.updated_at),
    reviewRequestLogins:
      pull.assignees?.map((user) => (typeof user === "string" ? user : user.login)) ?? [],
    labels: pull.labels?.map((label) => ({ name: label.name, color: label.color ?? null })) ?? [],
  };
}
function toBranchRequest(pull: Pull, repository: string): ChangeRequest {
  const row = toRow(pull, repository);
  const source = row.headRepositoryNameWithOwner;
  return {
    provider: definition.kind,
    number: row.number,
    title: row.title,
    url: row.url,
    state: row.state,
    baseRefName: row.baseBranch,
    headRefName: row.headBranch,
    ...(pull.head.sha ? { headSha: pull.head.sha } : {}),
    updatedAt: DateTime.make(pull.updated_at),
    headRepositoryNameWithOwner: source ?? null,
    headRepositoryOwnerLogin: source?.split("/")[0] ?? null,
    isCrossRepository: source != null && source.toLowerCase() !== repository.toLowerCase(),
    isDraft: row.isDraft,
    closedAt: pull.closed_at ? time(pull.closed_at) : null,
    mergedAt: pull.merged_at ? time(pull.merged_at) : null,
  };
}
const repoFromRemote = (url: string) =>
  parseGitRemoteHost(url)?.hostname === host ? Source.repositoryPathFromRemoteUrl(url) : null;
const sourceError = (cwd: string, operation: string, detail: string) =>
  new SourceControlProviderError({ provider: definition.kind, cwd, operation, detail });

const make = Effect.gen(function* () {
  const request = yield* Api.make;
  const server = yield* SourceControlHost.SourceControlHost;
  const fs = yield* FileSystem.FileSystem;
  const repoPath = (
    repository: string,
    operation: string,
  ): Effect.Effect<string, ReturnType<typeof Api.failure>> => {
    const path = Api.repositoryPath(repository);
    return path
      ? Effect.succeed(path)
      : Effect.fail(Api.failure(operation, "GitCode repositories use owner/name."));
  };
  const viewer = request({ operation: "getViewer", path: "/user" }, Json.actor).pipe(
    Effect.map((user) => user.login),
  );
  const getPull = Effect.fn("GitCode.getPull")(function* (repository: string, number: number) {
    const path = yield* repoPath(repository, "getChangeRequest");
    return yield* request(
      { operation: "getChangeRequest", path: `${path}/pulls/${number}` },
      Json.pull,
    );
  });
  const getPage = Effect.fn("GitCode.getPage")(function* (
    repository: string,
    query: URLSearchParams,
  ) {
    const path = yield* repoPath(repository, "listChangeRequests");
    return yield* request(
      { operation: "listChangeRequests", path: `${path}/pulls`, query },
      Json.pulls,
    );
  });
  const changePath = (
    input: ProviderRepositoryRef & { readonly number: number },
    operation: string,
  ) =>
    repoPath(input.repository, operation).pipe(
      Effect.map((path) => `${path}/pulls/${input.number}`),
    );
  const getFiles = Effect.fn("GitCode.getFiles")(function* (
    input: ProviderRepositoryRef & { readonly number: number },
  ) {
    const path = yield* changePath(input, "diff");
    return yield* request({ operation: "diff", path: `${path}/files` }, Json.files);
  });
  const unsupported = () =>
    Effect.fail(Api.failure("action", "Open the pull request on GitCode to perform this action."));
  const pullRequests: PullRequestProviderApi = {
    kind: definition.kind,
    capabilities,
    servesHost: (value) => value === host,
    readsPublicHostWithoutCheckout: true,
    unavailableRequirement: {
      missing: "Add a GitCode personal access token in Settings → Source Control.",
      unauthenticated:
        "GitCode needs a valid personal access token. Check Settings → Source Control.",
    },
    getViewer: () => viewer,
    listChangeRequests: Effect.fn("GitCode.listBrowseableRequests")(function* (input) {
      const cursor = /^(\d+):(\d+)$/u.exec(input.cursor?.resumeAfter ?? "");
      const page = cursor ? Number(cursor[1]) : 1;
      const pageSize = cursor
        ? Math.min(100, Number(cursor[2]))
        : Math.max(1, Math.min(100, input.limit));
      const query = new URLSearchParams({
        state: input.state,
        sort: "updated",
        direction: "desc",
        page: String(page),
        per_page: String(pageSize),
      });
      const author =
        input.filters?.author === undefined
          ? input.involvement === "authored"
            ? input.viewer
            : undefined
          : resolvePullRequestAuthorFilter(input.filters.author, input.viewer);
      if (author) query.set("author", author);
      if (input.involvement === "reviewing") query.set("assignee", input.viewer);
      const items = yield* getPage(input.repository, query);
      const truncated = items.length === pageSize;
      return {
        items: items.map((pull) => toRow(pull, input.repository)),
        truncated,
        continues: true,
        ...(truncated ? { resumeAfter: `${page + 1}:${pageSize}` } : {}),
      };
    }),
    getChangeRequest: Effect.fn("GitCode.getChangeRequest")(function* (input) {
      const pull = yield* getPull(input.repository, input.number);
      const files =
        pull.changed_files == null
          ? yield* getFiles(input).pipe(Effect.orElseSucceed(() => []))
          : [];
      const row = toRow(pull, input.repository);
      return {
        ...row,
        additions:
          pull.added_lines == null
            ? files.reduce((sum, file) => sum + count(file.additions), 0)
            : row.additions,
        deletions:
          pull.removed_lines == null
            ? files.reduce((sum, file) => sum + count(file.deletions), 0)
            : row.deletions,
        headSha: pull.head.sha ?? null,
        body: pull.body ?? "",
        changedFiles: pull.changed_files == null ? files.length : count(pull.changed_files),
        mergedAt: pull.merged_at ? time(pull.merged_at) : null,
        closedAt: pull.closed_at ? time(pull.closed_at) : null,
        reviewers: (pull.assignees ?? []).map((user) =>
          typeof user === "string"
            ? { login: user, name: null, avatarUrl: null }
            : { login: user.login, name: user.name ?? null, avatarUrl: user.avatar_url ?? null },
        ),
        checks: [],
        mergeCapabilities: { merge: false, squash: false, rebase: false },
        viewerPermissions: permissions,
      };
    }),
    getChangeRequestActivity: Effect.fn("GitCode.activity")(function* (input) {
      const path = yield* changePath(input, "activity");
      const comments = yield* request(
        {
          operation: "activity",
          path: `${path}/comments`,
          query: new URLSearchParams({ per_page: "100" }),
        },
        Json.comments,
      );
      return {
        comments: comments.map((comment) => ({
          id: String(comment.id),
          kind: "issue-comment" as const,
          author: actor(comment.user),
          body: comment.body,
          createdAt: time(comment.created_at),
          editedAt: comment.updated_at ? time(comment.updated_at) : null,
          url: null,
          path: null,
          reviewState: null,
        })),
        commentCount: comments.length,
        commentsTruncated: comments.length === 100,
        reviewThreads: [],
        commits: [],
      };
    }),
    getViewerPermissions: () => Effect.succeed(permissions),
    getDiff: Effect.fn("GitCode.diff")(function* (input) {
      if (input.commit)
        return yield* Api.failure("diff", "GitCode only reports the full pull request diff here.");
      const files = yield* getFiles(input);
      return {
        patch: files.map(Json.renderFile).join("\n"),
        truncated: files.some((file) => !file.patch || file.patch.too_large === true),
        nextCursor: null,
      };
    }),
    runAction: unsupported,
    comment: unsupported,
    submitReview: unsupported,
    listReviewerCandidates: unsupported,
    setReviewerRequest: unsupported,
    replyToThread: unsupported,
    setReaction: unsupported,
    setThreadResolution: unsupported,
  };

  const resolveRepository = Effect.fn("GitCode.resolveRepository")(function* (input: {
    readonly cwd: string;
    readonly context?: Source.SourceControlProviderContext;
  }) {
    if (input.context) {
      const repository = repoFromRemote(input.context.remoteUrl);
      if (repository) return repository;
    }
    const remotes = yield* Effect.flatten(server.git.remotes(input.cwd)).pipe(
      Effect.mapError(() =>
        sourceError(input.cwd, "repository", "Could not read the Git remotes."),
      ),
    );
    const repository = remotes.remotes
      .map((remote) => repoFromRemote(remote.url))
      .find((item) => item !== null);
    if (!repository)
      return yield* sourceError(input.cwd, "repository", "No GitCode remote was found.");
    return repository;
  });
  const forSource = (cwd: string) =>
    Effect.mapError((error: { readonly operation: string; readonly detail: string }) =>
      sourceError(cwd, error.operation, error.detail),
    );
  const getRequest = Effect.fn("GitCode.getRequest")(function* (input: {
    readonly cwd: string;
    readonly context?: Source.SourceControlProviderContext;
    readonly reference: string;
  }) {
    const url = parseUrl(input.reference);
    const link = url && parsePullRequestUrl(url);
    const number =
      link?.number ?? (/^[1-9]\d*$/u.test(input.reference) ? Number(input.reference) : NaN);
    if (!Number.isSafeInteger(number))
      return yield* sourceError(
        input.cwd,
        "getChangeRequest",
        "Enter a GitCode pull request URL or number.",
      );
    const repository = link?.repository ?? (yield* resolveRepository(input));
    const pull = yield* getPull(repository, number).pipe(forSource(input.cwd));
    return toBranchRequest(pull, repository);
  });
  const sourceControl = Source.SourceControlProvider.of({
    kind: definition.kind,
    repositoryNameFromRemoteUrl: repoFromRemote,
    getChangeRequest: getRequest,
    listChangeRequests: Effect.fn("GitCode.listBranchRequests")(function* (input) {
      const repository = yield* resolveRepository(input);
      const source = Source.sourceControlRefFromInput(input);
      const branch = Source.sourceBranch(input);
      const limit = input.limit ?? 20;
      const items: ChangeRequest[] = [];
      for (let page = 1; page <= 3 && items.length < limit; page++) {
        const query = new URLSearchParams({
          state: input.state,
          sort: "updated",
          direction: "desc",
          page: String(page),
          per_page: "100",
          head: branch,
        });
        const pulls = yield* getPage(repository, query).pipe(forSource(input.cwd));
        for (const pull of pulls) {
          if (pull.head.ref !== branch || items.length >= limit) continue;
          const candidate = toBranchRequest(pull, repository);
          if (
            source?.repository &&
            candidate.headRepositoryNameWithOwner?.toLowerCase() !== source.repository.toLowerCase()
          )
            continue;
          if (
            source?.owner &&
            candidate.headRepositoryOwnerLogin?.toLowerCase() !== source.owner.toLowerCase()
          )
            continue;
          items.push(candidate);
        }
        if (pulls.length < 100) break;
      }
      return items;
    }),
    createChangeRequest: Effect.fn("GitCode.createRequest")(function* (input) {
      const target = input.target?.repository ?? (yield* resolveRepository(input));
      const path = yield* repoPath(target, "createChangeRequest").pipe(forSource(input.cwd));
      const source = Source.sourceControlRefFromInput(input);
      const branch = Source.sourceBranch(input);
      const owner = source?.repository?.split("/")[0] ?? source?.owner;
      const body = yield* fs
        .readFileString(input.bodyFile)
        .pipe(
          Effect.mapError(() =>
            sourceError(
              input.cwd,
              "createChangeRequest",
              "Could not read the pull request description.",
            ),
          ),
        );
      yield* request(
        {
          operation: "createChangeRequest",
          path: `${path}/pulls`,
          body: {
            title: input.title,
            body,
            head:
              owner && owner.toLowerCase() !== target.split("/")[0]?.toLowerCase()
                ? `${owner}:${branch}`
                : branch,
            base: input.baseRefName,
          },
        },
        Schema.Unknown,
      ).pipe(forSource(input.cwd));
    }),
    getDefaultBranch: Effect.fn("GitCode.getDefaultBranch")(function* (input) {
      const repository = yield* resolveRepository(input);
      const path = yield* repoPath(repository, "getDefaultBranch").pipe(forSource(input.cwd));
      const data = yield* request({ operation: "getDefaultBranch", path }, Json.repository).pipe(
        forSource(input.cwd),
      );
      return data.default_branch ?? null;
    }),
    getRepositoryCloneUrls: Effect.fn("GitCode.getRepositoryCloneUrls")(function* (input) {
      if (!Api.repositoryPath(input.repository)) {
        return yield* sourceError(
          input.cwd,
          "getRepositoryCloneUrls",
          "GitCode repositories use owner/name.",
        );
      }
      return {
        nameWithOwner: input.repository,
        url: `https://${host}/${input.repository}.git`,
        sshUrl: `git@${host}:${input.repository}.git`,
      };
    }),
    createRepository: Effect.fn("GitCode.createRepository")((input) =>
      Effect.fail(
        sourceError(input.cwd, "createRepository", "Create the repository on GitCode first."),
      ),
    ),
    checkoutChangeRequest: Effect.fn("GitCode.checkoutRequest")(function* (input) {
      const pull = yield* getRequest(input);
      const repository = pull.headRepositoryNameWithOwner;
      if (!repository || !Api.repositoryPath(repository))
        return yield* sourceError(
          input.cwd,
          "checkoutChangeRequest",
          "GitCode did not report the source repository.",
        );
      const { git } = server;
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* git.execute({
            operation: "GitCode.validateBranch",
            cwd: input.cwd,
            args: ["check-ref-format", `refs/heads/${pull.headRefName}`],
          });
          const remote = input.context;
          const remoteName =
            remote && repoFromRemote(remote.remoteUrl)?.toLowerCase() === repository.toLowerCase()
              ? remote.remoteName
              : yield* git.ensureRemote({
                  cwd: input.cwd,
                  preferredName: "gitcode",
                  url:
                    remote && isSshRemoteUrl(remote.remoteUrl)
                      ? `git@${host}:${repository}.git`
                      : `https://${host}/${repository}.git`,
                });
          const localBranch = pull.isCrossRepository
            ? `pr-${pull.number}/${pull.headRefName}`
            : pull.headRefName;
          const tracking = { cwd: input.cwd, remoteName, remoteBranch: pull.headRefName };
          if (input.force === true) {
            yield* git.fetchRemoteTrackingBranch(tracking);
            yield* git.execute({
              operation: "GitCode.checkoutRequest",
              cwd: input.cwd,
              args: [
                "checkout",
                "--no-track",
                "-B",
                localBranch,
                `refs/remotes/${remoteName}/${pull.headRefName}`,
                "--",
              ],
            });
          } else if (!(yield* git.listLocalBranchNames(input.cwd)).includes(localBranch)) {
            yield* git.fetchRemoteBranch({ ...tracking, localBranch });
          } else {
            yield* git.fetchRemoteTrackingBranch(tracking);
          }
          yield* git.setBranchUpstream({ ...tracking, branch: localBranch });
          yield* git.switchRef({ cwd: input.cwd, refName: localBranch });
        }),
      ).pipe(
        Effect.mapError(() =>
          sourceError(
            input.cwd,
            "checkoutChangeRequest",
            "Could not check out the GitCode pull request.",
          ),
        ),
      );
    }),
  });
  return {
    sourceControl,
    pullRequests,
    discovery: {
      type: "api" as const,
      kind: definition.kind,
      label: definition.label,
      installHint: pullRequests.unavailableRequirement?.missing ?? "",
      probeAuth: viewer.pipe(
        Effect.map((account) => providerAuth({ status: "authenticated", host, account })),
        Effect.catch((error) =>
          Effect.succeed(
            providerAuth({
              status: error.reason === "unauthenticated" ? "unauthenticated" : "unknown",
              host,
              detail: error.detail,
            }),
          ),
        ),
      ),
    },
  };
});

export const driver = defineSourceControlDriver({ kind: definition.kind, definition, make });
