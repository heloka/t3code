import { requireSettingsSecretLiteral } from "@t3tools/contracts/settingsSecretValue";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { PullRequestProviderError } from "@t3tools/source-control-core/server/PullRequestProvider";
import * as SourceControlHost from "@t3tools/source-control-core/server/SourceControlHost";
import { retryAtFromHeader } from "@t3tools/source-control-core/server/SourceControlRateLimit";
import { readSourceControlHostSettings } from "@t3tools/source-control-core/shared/definition";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Schema from "effect/Schema";
import { definition, host, settings } from "../shared/definition.ts";

const apiOrigin = "https://api.gitcode.com";
const missingToken = "Configure a GitCode personal access token in Settings → Source Control.";

export const failure = (
  operation: string,
  detail: string,
  reason: PullRequestProviderError["reason"] = "failed",
  retryAt?: number,
) =>
  new PullRequestProviderError({
    provider: definition.kind,
    operation,
    reason,
    detail,
    ...(retryAt === undefined ? {} : { retryAt }),
  });

export function repositoryPath(repository: string): string | null {
  return /^[\w.-]+\/[\w.-]+$/u.test(repository) &&
    repository.split("/").every((part) => part !== "." && part !== "..")
    ? `/repos/${repository.split("/").map(encodeURIComponent).join("/")}`
    : null;
}

export const make = Effect.gen(function* () {
  const server = yield* SourceControlHost.SourceControlHost;
  const http = yield* HttpClient.HttpClient;
  const environment = yield* HostProcess.Environment;
  const credential = Effect.fn("GitCodeApi.credential")(function* (operation: string) {
    const configured = yield* server.settings
      .getWithSecrets(definition.kind)
      .pipe(Effect.mapError(() => failure(operation, "Could not read GitCode settings.")));
    const saved = yield* requireSettingsSecretLiteral(
      readSourceControlHostSettings(settings, configured.sourceControlHosts[definition.kind]).token,
      configured.secretProviders,
    ).pipe(Effect.mapError((error) => failure(operation, error.message, "unauthenticated")));
    const explicit = saved || environment.GITCODE_TOKEN?.trim();
    if (explicit) return explicit;

    const result = yield* server.process
      .run({
        operation: "GitCodeApi.credential",
        command: "git",
        args: ["-c", "credential.interactive=false", "credential", "fill"],
        // Use the host's global Git settings, independently of repository-local helpers.
        cwd: yield* HostProcess.HomeDirectory,
        stdin: `protocol=https\nhost=${host}\n\n`,
        env: {
          GIT_TERMINAL_PROMPT: "0",
          GIT_ASKPASS: "",
          SSH_ASKPASS: "",
          GCM_INTERACTIVE: "never",
        },
        allowNonZeroExit: true,
        maxOutputBytes: 8192,
        timeoutMs: 2500,
      })
      .pipe(Effect.mapError(() => failure(operation, missingToken, "unauthenticated")));
    const password = /^password=(.+)$/mu.exec(result.stdout)?.[1];
    if (result.exitCode !== 0 || !password)
      return yield* failure(operation, missingToken, "unauthenticated");
    return password;
  });

  const request = Effect.fn("GitCodeApi.request")(function* <
    S extends Schema.Top & { readonly DecodingServices: never },
  >(
    input: {
      readonly operation: string;
      readonly path: string;
      readonly query?: URLSearchParams;
      readonly body?: object;
    },
    schema: S,
  ) {
    const token = yield* credential(input.operation);
    const url = new URL(`/api/v5${input.path}`, apiOrigin);
    if (input.query) url.search = input.query.toString();
    const base = (input.body ? HttpClientRequest.post(url) : HttpClientRequest.get(url)).pipe(
      HttpClientRequest.bearerToken(token),
      HttpClientRequest.acceptJson,
    );
    return yield* Effect.gen(function* () {
      const response = yield* http
        .execute(input.body ? base.pipe(HttpClientRequest.bodyJsonUnsafe(input.body)) : base)
        .pipe(
          Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
          Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
          Effect.mapError(() => failure(input.operation, "Could not reach GitCode.")),
        );
      if (response.status < 200 || response.status >= 300) {
        const reason =
          response.status === 401
            ? "unauthenticated"
            : response.status === 403
              ? "forbidden"
              : response.status === 404
                ? "not-found"
                : response.status === 429
                  ? "rate-limited"
                  : "failed";
        const retryAt =
          response.status === 429
            ? retryAtFromHeader(response.headers["retry-after"], yield* Clock.currentTimeMillis)
            : undefined;
        return yield* failure(
          input.operation,
          `GitCode returned HTTP ${response.status}.`,
          reason,
          retryAt,
        );
      }
      const json = yield* response.json.pipe(
        Effect.mapError(() => failure(input.operation, "GitCode returned unreadable JSON.")),
      );
      return yield* Schema.decodeEffect(schema)(json).pipe(
        Effect.mapError(() => failure(input.operation, "GitCode returned an unexpected response.")),
      );
    }).pipe(
      Effect.timeoutOrElse({
        duration: "12 seconds",
        orElse: () => Effect.fail(failure(input.operation, "GitCode did not respond in time.")),
      }),
    );
  });
  return request;
});
