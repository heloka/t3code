import { makeProviderSettingsSchema } from "@t3tools/contracts/settings";
import { SettingsSecretValue } from "@t3tools/contracts/settingsSecretValue";
import { SourceControlProviderKind } from "@t3tools/contracts/sourceControl";
import {
  buildCommitUrl,
  defineSourceControl,
  isChangeRequestInProjectRepository,
  isChangeRequestOnProjectHost,
  parseChangeRequestPath,
  parseCommitPath,
  projectChangeRequestHost,
  repositoryUrlFromPagePath,
} from "@t3tools/source-control-core/shared/definition";
import { parseUrl } from "@t3tools/shared/url";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export const host = "gitcode.com";
const kind = SourceControlProviderKind.make("gitcode");
const prPath = /^\/([^/]+\/[^/]+)\/(?:pulls|merge_requests)\/(\d+)(?:\/|$)/u;
const commitPath = /^\/([^/]+\/[^/]+)\/commit\/([a-f0-9]+)\/?$/iu;
const repositoryPage = /^\/([^/]+\/[^/]+)\/(?:tree|blob)\/[^/]/u;

export const settings = makeProviderSettingsSchema({
  token: SettingsSecretValue.pipe(
    Schema.withDecodingDefault(Effect.succeed("")),
    Schema.annotateKey({
      title: "Personal access token",
      description:
        "Overrides GITCODE_TOKEN and the Git credential helper for GitCode pull requests.",
      providerSettingsForm: { control: "password" },
    }),
  ),
});

const isGitCodeUrl = (url: URL) => url.protocol === "https:" && url.host === host;
export const parsePullRequestUrl = (url: URL) =>
  isGitCodeUrl(url) ? parseChangeRequestPath(url, prPath) : null;

export const definition = defineSourceControl({
  kind,
  label: "GitCode",
  pickerLabel: "GitCode",
  icon: null,
  changeRequest: {
    shortLabel: "PR",
    shortLabelWithArticle: "a PR",
    singular: "pull request",
    plural: "pull requests",
  },
  repositoryPathHint: "owner/repository",
  publicHost: host,
  publishDescription: host,
  publishHost: () => host,
  newRepositoryOwner: () => null,
  defaultCloneTransport: "https",
  changeRequestUrl: ({ repository, number }) =>
    `https://${host}/${repository}/merge_requests/${number}`,
  parseChangeRequestUrl: parsePullRequestUrl,
  commitUrl: (input) => buildCommitUrl(input, "commit"),
  parseCommitUrl: (url) => (isGitCodeUrl(url) ? parseCommitPath(url, commitPath) : null),
  repositoryUrlFromPage: (url) =>
    isGitCodeUrl(url) ? repositoryUrlFromPagePath(url, repositoryPage) : null,
  changeRequestUrlFromReferenceAutolink: () => null,
  changeRequestActions: new Set(),
  checkoutCommand: () => null,
  authorProfileUrl: ({ login }) => `https://${host}/${encodeURIComponent(login)}`,
  reviewSummaryRequired: () => false,
  checkoutCommandArgument: () => null,
  isChangeRequestReference: (value) => {
    const url = parseUrl(value);
    return url !== null && parsePullRequestUrl(url) !== null;
  },
  checkoutChangeRequestHost: () => null,
  recognizeRemote: ({ hostname }) =>
    hostname === host ? { kind, name: "GitCode", baseUrl: `https://${host}` } : null,
  isChangeRequestInRepository: (identity, link) =>
    isChangeRequestInProjectRepository(projectChangeRequestHost(identity, kind), identity, link),
  canReadChangeRequestOnHost: (identity, link) =>
    isChangeRequestOnProjectHost(projectChangeRequestHost(identity, kind), identity, link),
  settings,
});
