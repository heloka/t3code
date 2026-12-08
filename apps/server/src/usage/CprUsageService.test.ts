import { expect, it } from "@effect/vitest";
import {
  CprUsageResult,
  SecretProviderId,
  UsageLimitSourceId,
  normalizeCprEndpoint,
  type CprUsageRange,
} from "@t3tools/contracts";
import * as SecretResolver from "@t3tools/secret-provider-core/server/SecretResolver";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { FetchHttpClient } from "effect/http";

import * as ServerSettings from "../serverSettings.ts";
import * as CprUsageService from "./CprUsageService.ts";

const isCprUsageResult = Schema.is(CprUsageResult);
const sourceId = UsageLimitSourceId.make("hub");
const now = Date.parse("2026-07-24T15:32:00Z");

const usage = {
  inputTokens: 100,
  cachedInputTokens: 30,
  cacheWriteInputTokens: 10,
  outputTokens: 50,
  reasoningOutputTokens: 15,
  totalTokens: 150,
};
const tokens = {
  uncachedInputTokens: 60,
  cachedInputTokens: 30,
  cacheCreationTokens: 10,
  outputTokens: 50,
  reasoningTokens: 15,
};

function testingLayer(respond: (url: URL) => Response) {
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    expect(url.origin).toBe("https://cpr.example");
    expect(init?.redirect).toBe("error");
    expect(init?.credentials).toBe("omit");
    const headers = new Headers(init?.headers);
    expect(headers.get("x-api-key")).toBe("test-admin-key");
    expect(headers.has("authorization")).toBe(false);
    expect(headers.has("cookie")).toBe(false);
    return respond(url);
  };
  return CprUsageService.layer.pipe(
    Layer.provide([
      ServerSettings.layerTest({
        usageLimitSources: {
          [sourceId]: {
            kind: "cpr",
            url: "https://CPR.EXAMPLE:443/reverse-proxy///",
            managementKey: { provider: SecretProviderId.make("test"), reference: "item/admin" },
            enabled: true,
          },
        },
      }),
      Layer.succeed(SecretResolver.SecretResolver, {
        label: (provider) => Effect.succeed(provider),
        read: (references) => Effect.succeed(references.map(() => "test-admin-key")),
        invalidate: () => Effect.void,
      }),
      FetchHttpClient.layer,
    ]),
    Layer.provide(Layer.succeed(FetchHttpClient.Fetch, fetch)),
  );
}

const reply = (data: unknown) => Response.json({ code: 200, message: "ok", data });

it.effect(
  "normalizes endpoint URLs and lists key IDs and names only, using the saved admin secret",
  () => {
    const cursors: (string | null)[] = [];
    return Effect.gen(function* () {
      const service = yield* CprUsageService.CprUsageService;
      const keys = yield* service.keys({ sourceId });
      expect(cursors).toEqual([null, "next"]);
      expect(keys).toEqual({
        items: [
          { id: "key-a", name: "First" },
          { id: "key-b", name: "Second" },
        ],
        truncated: false,
      });
    }).pipe(
      Effect.provide(
        testingLayer((url) => {
          expect(url.pathname).toBe("/reverse-proxy/api/admin/client-keys");
          const cursor = url.searchParams.get("cursor");
          cursors.push(cursor);
          return reply(
            cursor === null
              ? {
                  items: [{ id: "key-a", name: "First", prefix: "fake-prefix" }],
                  nextCursor: "next",
                }
              : { items: [{ id: "key-b", name: "Second" }], nextCursor: null },
          );
        }),
      ),
    );
  },
);

it.effect.each(["24h", "7d", "30d"] as const satisfies readonly CprUsageRange[])(
  "reads gateway %s totals, trend, and models using one time range",
  (range) => {
    const seen = new Set<string>();
    return Effect.gen(function* () {
      yield* TestClock.setTime(now);
      const service = yield* CprUsageService.CprUsageService;
      const result = yield* service.usage({ sourceId, range });
      expect(seen).toEqual(
        new Set([
          "dashboard/summary",
          "dashboard/trend",
          "usage/records/summary",
          "usage/insights/overview",
          "usage/insights/diagnostics",
        ]),
      );
      expect(result.totals).toEqual({ requests: 2, totalTokens: 150, costUsd: 0.75, tokens });
      expect(result.periods).toEqual([
        {
          day: "2026-07-24",
          ...(range === "24h" ? { hourStart: "2026-07-24T15:00:00.000Z" } : {}),
          requests: 2,
          totalTokens: 150,
          costUsd: 0.75,
          tokens: null,
        },
      ]);
      expect(result.models).toEqual([
        { model: "gpt-example", requests: 2, totalTokens: 150, costUsd: 0.75, tokens: null },
      ]);
      expect(isCprUsageResult(result)).toBe(true);
    }).pipe(
      Effect.provide(
        testingLayer((url) => {
          const path = url.pathname.split("/api/admin/")[1]!;
          seen.add(path);
          expect(url.searchParams.get("endTime")).toBe("2026-07-24T15:32:00.000Z");
          expect(url.searchParams.get("startTime")).toBe(
            {
              "24h": "2026-07-23T15:32:00.000Z",
              "7d": "2026-07-18T00:00:00.000Z",
              "30d": "2026-06-25T00:00:00.000Z",
            }[range],
          );
          const bucket = "2026-07-24T15:15:00Z";
          switch (path) {
            case "dashboard/summary":
              expect(url.searchParams.get("kind")).toBe("usage");
              return reply({ analytics: { state: "ready" } });
            case "dashboard/trend":
              expect(url.searchParams.get("kind")).toBe("usage");
              return reply({ points: [{ bucket, requestsValue: 2, tokensValue: 150 }] });
            case "usage/records/summary":
              return reply({ logicalRequests: { ...usage, requestCount: 2 } });
            case "usage/insights/overview":
              return reply({
                cost: {
                  estimatedCost: "0.75",
                  cacheSavings: "0.12",
                  points: [{ bucket, estimatedCost: "0.75" }],
                },
              });
            case "usage/insights/diagnostics":
              expect(url.searchParams.get("dimension")).toBe("model");
              return reply({
                items: [
                  {
                    key: "gpt-example",
                    name: "gpt-example",
                    requestCount: 2,
                    totalTokens: 150,
                    estimatedCost: "0.75",
                  },
                ],
              });
            default:
              throw new Error(`Unexpected endpoint ${path}`);
          }
        }),
      ),
    );
  },
);

it.effect.each(["7d", "30d"] as const)(
  "reads model totals and sums all daily series for one key over %s",
  (range) => {
    const date = "2026-07-24";
    const totals = { requests: 4, tokens: 200, costUsd: "0.24" };
    const used = new Set<string>();
    return Effect.gen(function* () {
      yield* TestClock.setTime(now);
      const service = yield* CprUsageService.CprUsageService;
      const result = yield* service.usage({ sourceId, range, keyId: "key-a" });
      expect(result.totals).toEqual({ requests: 4, totalTokens: 200, costUsd: 0.24, tokens: null });
      expect(result.periods).toEqual([{ day: date, ...result.totals }]);
      expect(result.models).toEqual([{ model: "gpt-example", ...result.totals }]);
      expect(used).toEqual(new Set(["costUsd", "tokens", "requests", "models"]));
    }).pipe(
      Effect.provide(
        testingLayer((url) => {
          expect(url.searchParams.get("period")).toBe(range);
          expect(url.searchParams.get("id")).toBe("key-a");
          const metric = url.searchParams.get("metric") ?? "models";
          used.add(metric);
          expect(url.searchParams.get("asOf")).toBe(String(metric === "costUsd" ? now : now - 123));
          if (metric === "models") {
            expect(url.pathname).toContain("/client-keys/statistics/models");
            return reply([{ model: "gpt-example", totals }]);
          }
          expect(url.pathname).toContain("/client-keys/statistics");
          const halves = { costUsd: "0.12", tokens: "100", requests: "2" };
          const value = halves[metric as keyof typeof halves];
          return reply({
            dates: [date],
            asOf: now - 123,
            totals,
            series: [
              { model: "gpt-example", points: [{ date, value }] },
              { model: null, points: [{ date, value }] },
            ],
          });
        }),
      ),
    );
  },
);

it.effect(
  "matches stable key IDs across pages, buckets matching records, and reports the pagination cap",
  () => {
    const pages: number[] = [];
    return Effect.gen(function* () {
      yield* TestClock.setTime(now);
      const service = yield* CprUsageService.CprUsageService;
      const result = yield* service.usage({ sourceId, range: "24h", keyId: "selected" });
      expect(pages).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
      expect(result.truncated).toBe(true);
      expect(result.totals).toEqual({
        requests: 2,
        totalTokens: 300,
        costUsd: 0.0024,
        tokens: {
          uncachedInputTokens: 120,
          cachedInputTokens: 60,
          cacheCreationTokens: 20,
          outputTokens: 100,
          reasoningTokens: 30,
        },
      });
      expect(result.periods.map(({ hourStart, requests }) => [hourStart, requests])).toEqual([
        ["2026-07-24T14:00:00.000Z", 1],
        ["2026-07-24T15:00:00.000Z", 1],
      ]);
      expect(result.models).toMatchObject([{ model: "gpt-example", requests: 2 }]);
    }).pipe(
      Effect.provide(
        testingLayer((url) => {
          if (url.pathname.endsWith("/detail")) {
            const clientApiKeyId = url.searchParams.get("id") === "other" ? "other" : "selected";
            return reply({
              clientApiKeyId,
              attempts: [{ estimatedCostAmount: "0.0012", estimatedCostCurrency: "USD" }],
            });
          }
          expect(url.pathname).toContain("/usage/records");
          expect(url.searchParams.get("clientApiKeyName")).toBeNull();
          expect(url.searchParams.get("pageSize")).toBe("100");
          const page = Number(url.searchParams.get("currentPage"));
          pages.push(page);
          const row = (id: string, createdAt: string, name: string) => ({
            id,
            model: "gpt-example",
            requestedModel: null,
            clientApiKeyName: name,
            tokenDetails: usage,
            billing: { totalAmountDisplay: "$0.0012" },
            createdAt,
          });
          return reply({
            total: 1001,
            items:
              page === 1
                ? [
                    row("first", "2026-07-24T15:01:00Z", "Former name"),
                    row("other", "2026-07-24T14:01:00Z", "Same name"),
                  ]
                : [row("second", "2026-07-24T14:02:00Z", "Current name")],
          });
        }),
      ),
    );
  },
);

it.effect("rejects unsafe URLs before making a request", () =>
  Effect.gen(function* () {
    const service = yield* CprUsageService.CprUsageService;
    for (const url of [
      "file:///tmp/cpr",
      "https://user:pass@cpr.example/",
      "https://cpr.example/?key=1",
      "https://cpr.example/#hash",
    ]) {
      expect(normalizeCprEndpoint(url)).toBeNull();
      expect(
        yield* service
          .test({ kind: "draft", url, managementKey: "test-admin-key" })
          .pipe(Effect.flip),
      ).toMatchObject({ reason: "invalidUrl" });
    }
  }).pipe(
    Effect.provide(
      testingLayer(() => {
        throw new Error("Unexpected HTTP request");
      }),
    ),
  ),
);

it.effect.each(["authentication", "network", "invalidResponse"] as const)(
  "keeps the Admin API key out of %s errors",
  (reason) =>
    Effect.gen(function* () {
      const service = yield* CprUsageService.CprUsageService;
      const error = yield* service
        .test({
          kind: "draft",
          url: "https://cpr.example/reverse-proxy",
          managementKey: "test-admin-key",
        })
        .pipe(Effect.flip);
      expect(error.reason).toBe(reason);
      expect(JSON.stringify(error)).not.toContain("test-admin-key");
    }).pipe(
      Effect.provide(
        testingLayer(() => {
          if (reason === "network") throw new Error("Network failure mentioning test-admin-key");
          if (reason === "authentication") return new Response("test-admin-key", { status: 401 });
          return new Response("test-admin-key");
        }),
      ),
    ),
);
