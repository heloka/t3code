import {
  type CprClientKeys,
  type CprHubInput,
  type CprTestInput,
  CprUsageError,
  type CprUsageInput,
  type CprUsageResult,
  type CprUsageTotals,
  NonNegativeInt,
  normalizeCprEndpoint,
  type SettingsSecretValue,
  UsageDay,
  type UsageTokenTotals,
} from "@t3tools/contracts";
import * as SecretResolver from "@t3tools/secret-provider-core/server/SecretResolver";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Context from "effect/Context";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";

import { requireSettingsSecret } from "../secrets/settingsSecretValue.ts";
import * as Settings from "../serverSettings.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const PAGE_SIZE = 100;
const MAX_KEY_PAGES = 20;
const MAX_RECORD_PAGES = 10;
const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;

const NullableCount = Schema.NullOr(NonNegativeInt);
const Timestamp = Schema.String.check(
  Schema.makeFilter((value) => Number.isFinite(Date.parse(value))),
);
const TokenDetails = Schema.Struct({
  inputTokens: NullableCount,
  cachedInputTokens: NullableCount,
  cacheWriteInputTokens: NullableCount,
  outputTokens: NullableCount,
  reasoningOutputTokens: NullableCount,
  totalTokens: NullableCount,
});
const Billing = Schema.NullOr(Schema.Struct({ totalAmountDisplay: Schema.String }));
const RecordRow = Schema.Struct({
  id: Schema.String,
  createdAt: Timestamp,
  model: Schema.NullOr(Schema.String),
  requestedModel: Schema.NullOr(Schema.String),
  tokenDetails: TokenDetails,
  billing: Billing,
});
const RecordPage = Schema.Struct({
  items: Schema.Array(RecordRow).check(Schema.isMaxLength(PAGE_SIZE)),
  total: NonNegativeInt,
});
const RecordDetail = Schema.Struct({
  clientApiKeyId: Schema.NullOr(Schema.String),
  attempts: Schema.Array(
    Schema.Struct({
      estimatedCostAmount: Schema.NullOr(Schema.String),
      estimatedCostCurrency: Schema.NullOr(Schema.String),
    }),
  ),
});
const KeyPage = Schema.Struct({
  items: Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String })).check(
    Schema.isMaxLength(PAGE_SIZE),
  ),
  nextCursor: Schema.NullOr(Schema.String.check(Schema.isMaxLength(512))),
});
const KeyTotals = Schema.Struct({
  requests: NonNegativeInt,
  tokens: NullableCount,
  costUsd: Schema.NullOr(Schema.String),
});
const KeyStats = Schema.Struct({
  dates: Schema.Array(UsageDay),
  asOf: NonNegativeInt,
  totals: KeyTotals,
  series: Schema.Array(
    Schema.Struct({
      points: Schema.Array(Schema.Struct({ date: UsageDay, value: Schema.NullOr(Schema.String) })),
    }),
  ),
});
const KeyModels = Schema.Array(Schema.Struct({ model: Schema.String, totals: KeyTotals }));
const Dashboard = Schema.Struct({
  analytics: Schema.Struct({ state: Schema.String }),
});
const DashboardTrend = Schema.Struct({
  points: Schema.Array(
    Schema.Struct({
      bucket: Timestamp,
      requestsValue: NonNegativeInt,
      tokensValue: NonNegativeInt,
    }),
  ),
});
const RecordSummary = Schema.Struct({
  logicalRequests: Schema.Struct({ ...TokenDetails.fields, requestCount: NonNegativeInt }),
});
const CostOverview = Schema.Struct({
  cost: Schema.Struct({
    estimatedCost: Schema.NullOr(Schema.String),
    cacheSavings: Schema.NullOr(Schema.String),
    points: Schema.Array(
      Schema.Struct({
        bucket: Timestamp,
        estimatedCost: Schema.NullOr(Schema.String),
      }),
    ),
  }),
});
const ModelDiagnostics = Schema.Struct({
  items: Schema.Array(
    Schema.Struct({
      key: Schema.String,
      name: Schema.String,
      requestCount: NonNegativeInt,
      totalTokens: NonNegativeInt,
      estimatedCost: Schema.NullOr(Schema.String),
    }),
  ),
});
const Envelope = Schema.Struct({ code: Schema.Number, data: Schema.Unknown });
const decodeEnvelope = Schema.decodeEffect(Schema.fromJsonString(Envelope));

type Connection = {
  readonly endpoint: string;
  readonly key: string;
  readonly requestTimeout: Duration.Input;
};
type Period = CprUsageResult["periods"][number];
type Model = CprUsageResult["models"][number];

export class CprUsageService extends Context.Service<
  CprUsageService,
  {
    readonly test: (input: CprTestInput) => Effect.Effect<void, CprUsageError>;
    readonly keys: (input: CprHubInput) => Effect.Effect<CprClientKeys, CprUsageError>;
    readonly usage: (input: CprUsageInput) => Effect.Effect<CprUsageResult, CprUsageError>;
  }
>()("t3/usage/CprUsageService") {}

function iso(time: number): string {
  return DateTime.formatIso(DateTime.makeUnsafe(time));
}

function dayAt(time: number): UsageDay {
  return UsageDay.make(iso(time).slice(0, 10));
}

function windowFor(start: number, end: number, hourly: boolean): CprUsageResult["window"] {
  return {
    sinceDay: dayAt(start),
    untilDay: dayAt(end),
    timeZone: "UTC",
    ...(hourly
      ? { resolution: "hour", sinceTime: iso(start), untilTime: iso(end) }
      : { resolution: "day" }),
  };
}

function tokenTotals(raw: typeof TokenDetails.Type): UsageTokenTotals | null {
  if (raw.inputTokens === null && raw.outputTokens === null) return null;
  const cachedInputTokens = raw.cachedInputTokens ?? 0;
  const cacheCreationTokens = raw.cacheWriteInputTokens ?? 0;
  return {
    uncachedInputTokens: Math.max(
      0,
      (raw.inputTokens ?? 0) - cachedInputTokens - cacheCreationTokens,
    ),
    cachedInputTokens,
    cacheCreationTokens,
    outputTokens: raw.outputTokens ?? 0,
    reasoningTokens: raw.reasoningOutputTokens ?? 0,
  };
}

function numeric(value: string | null): number | null {
  if (value === null || !/^\d+(?:\.\d+)?$/.test(value)) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function sumKnown(a: number | null, b: number | null): number | null {
  return a === null && b === null ? null : (a ?? 0) + (b ?? 0);
}

const EMPTY_TOTALS: CprUsageTotals = { requests: 0, totalTokens: 0, tokens: null, costUsd: null };

function addTotals(a: CprUsageTotals, b: CprUsageTotals): CprUsageTotals {
  const left = a.tokens;
  const right = b.tokens;
  return {
    requests: a.requests + b.requests,
    totalTokens: a.totalTokens + b.totalTokens,
    costUsd: sumKnown(a.costUsd, b.costUsd),
    tokens:
      left && right
        ? {
            uncachedInputTokens: left.uncachedInputTokens + right.uncachedInputTokens,
            cachedInputTokens: left.cachedInputTokens + right.cachedInputTokens,
            cacheCreationTokens: left.cacheCreationTokens + right.cacheCreationTokens,
            outputTokens: left.outputTokens + right.outputTokens,
            reasoningTokens: left.reasoningTokens + right.reasoningTokens,
          }
        : (left ?? right),
  };
}

function addTo(map: Map<string, CprUsageTotals>, key: string, totals: CprUsageTotals) {
  map.set(key, addTotals(map.get(key) ?? EMPTY_TOTALS, totals));
}

function statsTotals(totals: typeof KeyTotals.Type): CprUsageTotals {
  return {
    requests: totals.requests,
    totalTokens: totals.tokens ?? 0,
    costUsd: numeric(totals.costUsd),
    tokens: null,
  };
}

function seriesTotals(stats: typeof KeyStats.Type): ReadonlyMap<UsageDay, number | null> {
  const days = new Map<UsageDay, number | null>();
  for (const { points } of stats.series) {
    for (const { date, value } of points) {
      days.set(date, sumKnown(days.get(date) ?? null, numeric(value)));
    }
  }
  return days;
}

function recordTotals(
  row: typeof RecordRow.Type,
  detail: typeof RecordDetail.Type,
): CprUsageTotals {
  const tokens = tokenTotals(row.tokenDetails);
  const displayUsd = row.billing?.totalAmountDisplay.match(/^(?:≈ )?\$(\d+(?:\.\d+)?)$/)?.[1];
  const attemptsUsd = detail.attempts.reduce(
    (sum, attempt) =>
      sumKnown(
        sum,
        attempt.estimatedCostCurrency === "USD" ? numeric(attempt.estimatedCostAmount) : null,
      ),
    null as number | null,
  );
  return {
    requests: 1,
    totalTokens:
      row.tokenDetails.totalTokens ??
      (tokens === null
        ? 0
        : tokens.uncachedInputTokens +
          tokens.cachedInputTokens +
          tokens.cacheCreationTokens +
          tokens.outputTokens),
    costUsd: attemptsUsd ?? numeric(displayUsd ?? null),
    tokens,
  };
}

const make = Effect.gen(function* () {
  const http = yield* HttpClient.HttpClient;
  const settings = yield* Settings.ServerSettingsService;
  const secrets = yield* SecretResolver.SecretResolver;

  const connect = Effect.fn("CprUsageService.connect")(function* (
    url: string,
    value: SettingsSecretValue,
  ) {
    const endpoint = normalizeCprEndpoint(url);
    if (endpoint === null) return yield* new CprUsageError({ reason: "invalidUrl" });
    const key = yield* requireSettingsSecret(secrets, value).pipe(
      Effect.mapError(() => new CprUsageError({ reason: "missingKey" })),
    );
    if (!/^[!-~]+$/.test(key) || key.length > 8192) {
      return yield* new CprUsageError({ reason: "missingKey" });
    }
    return { endpoint, key, requestTimeout: "8 seconds" } satisfies Connection;
  });

  const saved = Effect.fn("CprUsageService.saved")(function* (
    sourceId: CprHubInput["sourceId"],
    includeDisabled = false,
  ) {
    const config = (yield* settings.getSettings.pipe(
      Effect.mapError(() => new CprUsageError({ reason: "missingHub" })),
    )).usageLimitSources[sourceId];
    if (config?.kind !== "cpr" || (!includeDisabled && !config.enabled)) {
      return yield* new CprUsageError({ reason: "missingHub" });
    }
    return yield* connect(config.url, config.managementKey);
  });

  const get = Effect.fn("CprUsageService.get")(
    function* <S extends Schema.Decoder<unknown>>(
      connection: Connection,
      path: string,
      params: Record<string, string>,
      schema: S,
    ) {
      const url = new URL(`${connection.endpoint}/api/admin/${path}`);
      url.search = new URLSearchParams(params).toString();
      const request = HttpClientRequest.get(url).pipe(
        HttpClientRequest.setHeaders({
          Accept: "application/json",
          "x-api-key": connection.key,
        }),
      );
      const response = yield* http
        .execute(request)
        .pipe(Effect.mapError(() => new CprUsageError({ reason: "network" })));
      if (response.status < 200 || response.status >= 300) {
        return yield* new CprUsageError({
          reason:
            response.status === 401 || response.status === 403 ? "authentication" : "upstream",
          status: response.status,
        });
      }
      let received = 0;
      const body = yield* response.stream.pipe(
        Stream.mapEffect((chunk) => {
          received += chunk.byteLength;
          return received > MAX_RESPONSE_BYTES
            ? Effect.fail(new CprUsageError({ reason: "invalidResponse" }))
            : Effect.succeed(chunk);
        }),
        Stream.decodeText(),
        Stream.runFold(
          () => "",
          (text, chunk) => text + chunk,
        ),
        Effect.mapError(() => new CprUsageError({ reason: "invalidResponse" })),
      );
      const envelope = yield* decodeEnvelope(body).pipe(
        Effect.mapError(() => new CprUsageError({ reason: "invalidResponse" })),
      );
      if (envelope.code !== 200) {
        return yield* new CprUsageError({
          reason: envelope.code === 40103 ? "authentication" : "upstream",
        });
      }
      return yield* Schema.decodeUnknownEffect(schema)(envelope.data).pipe(
        Effect.mapError(() => new CprUsageError({ reason: "invalidResponse" })),
      );
    },
    (effect, connection) =>
      effect.pipe(
        Effect.provideService(FetchHttpClient.RequestInit, {
          redirect: "error",
          credentials: "omit",
        }),
        Effect.timeoutOrElse({
          duration: connection.requestTimeout,
          orElse: () => Effect.fail(new CprUsageError({ reason: "timeout" })),
        }),
      ),
  );

  const test = Effect.fn("CprUsageService.test")(function* (input: CprTestInput) {
    const connection = yield* input.kind === "saved"
      ? saved(input.sourceId, true)
      : connect(input.url, input.managementKey);
    yield* get(connection, "client-keys", { limit: "1" }, KeyPage);
  });

  const keys = Effect.fn("CprUsageService.keys")(
    function* ({ sourceId }: CprHubInput) {
      const connection = yield* saved(sourceId);
      const items = new Map<string, CprClientKeys["items"][number]>();
      let cursor: string | null = null;
      for (let page = 0; page < MAX_KEY_PAGES; page++) {
        const result: typeof KeyPage.Type = yield* get(
          connection,
          "client-keys",
          {
            limit: String(PAGE_SIZE),
            sortBy: "name",
            sortDirection: "asc",
            ...(cursor ? { cursor } : {}),
          },
          KeyPage,
        );
        for (const { id, name } of result.items) {
          if (id.trim() && name.trim()) items.set(id, { id, name });
        }
        if (result.nextCursor === null) return { items: [...items.values()], truncated: false };
        if (result.nextCursor === cursor) break;
        cursor = result.nextCursor;
      }
      return { items: [...items.values()], truncated: true };
    },
    (effect) =>
      effect.pipe(
        Effect.timeoutOrElse({
          duration: "25 seconds",
          orElse: () => Effect.fail(new CprUsageError({ reason: "timeout" })),
        }),
      ),
  );

  const readKeyDays = Effect.fn("CprUsageService.readKeyDays")(function* (
    connection: Connection,
    id: string,
    period: "7d" | "30d",
    now: number,
  ) {
    const query = { id, period, asOf: String(now) };
    const base = yield* get(
      connection,
      "client-keys/statistics",
      { ...query, metric: "costUsd" },
      KeyStats,
    );
    const sinceDay = base.dates[0];
    const untilDay = base.dates.at(-1);
    if (!sinceDay || !untilDay) return yield* new CprUsageError({ reason: "invalidResponse" });
    const anchored = { ...query, asOf: String(base.asOf) };
    const [tokens, requests, models] = yield* Effect.all(
      [
        get(connection, "client-keys/statistics", { ...anchored, metric: "tokens" }, KeyStats),
        get(connection, "client-keys/statistics", { ...anchored, metric: "requests" }, KeyStats),
        get(connection, "client-keys/statistics/models", anchored, KeyModels),
      ],
      { concurrency: "unbounded" },
    );
    const costByDay = seriesTotals(base);
    const tokensByDay = seriesTotals(tokens);
    const requestsByDay = seriesTotals(requests);
    return {
      window: { sinceDay, untilDay, timeZone: "UTC", resolution: "day" },
      totals: statsTotals(base.totals),
      cacheSavingsUsd: null,
      periods: base.dates.map((day) => ({
        day,
        requests: requestsByDay.get(day) ?? 0,
        totalTokens: tokensByDay.get(day) ?? 0,
        costUsd: costByDay.get(day) ?? null,
        tokens: null,
      })),
      models: models.map(({ model, totals }) => ({
        model: model.trim(),
        ...statsTotals(totals),
      })),
      truncated: false,
    } satisfies CprUsageResult;
  });

  const readKeyHours = Effect.fn("CprUsageService.readKeyHours")(function* (
    connection: Connection,
    keyId: string,
    now: number,
  ) {
    const start = now - DAY;
    const periods = new Map<string, CprUsageTotals>();
    const models = new Map<string, CprUsageTotals>();
    const seen = new Set<string>();
    let totals = EMPTY_TOTALS;
    let truncated = true;
    for (let page = 1; page <= MAX_RECORD_PAGES; page++) {
      const result = yield* get(
        connection,
        "usage/records",
        {
          startTime: iso(start),
          endTime: iso(now),
          status: "all",
          currentPage: String(page),
          pageSize: String(PAGE_SIZE),
        },
        RecordPage,
      );
      const rows = result.items.filter((row) => {
        if (seen.has(row.id)) return false;
        seen.add(row.id);
        return true;
      });
      // Only record details expose the stable Key ID. Filtering by the current name misses renames.
      yield* Effect.forEach(
        rows,
        (row) =>
          get(connection, "usage/records/detail", { id: row.id }, RecordDetail).pipe(
            Effect.tap((detail) =>
              Effect.sync(() => {
                if (detail.clientApiKeyId !== keyId) return;
                const time = Date.parse(row.createdAt);
                if (time < start || time >= now) return;
                const entry = recordTotals(row, detail);
                totals = addTotals(totals, entry);
                addTo(periods, iso(Math.floor(time / HOUR) * HOUR), entry);
                addTo(models, row.model?.trim() || row.requestedModel?.trim() || "", entry);
              }),
            ),
          ),
        { concurrency: 8, discard: true },
      );
      if (page * PAGE_SIZE >= result.total || result.items.length === 0) {
        truncated = seen.size < result.total;
        break;
      }
    }
    return {
      window: windowFor(start, now, true),
      totals,
      cacheSavingsUsd: null,
      truncated,
      periods: [...periods]
        .map(([hourStart, value]) => ({
          ...value,
          day: dayAt(Date.parse(hourStart)),
          hourStart,
        }))
        .sort((a, b) => a.hourStart.localeCompare(b.hourStart)),
      models: [...models].map(([model, value]) => ({ ...value, model })),
    } satisfies CprUsageResult;
  });

  const readGateway = Effect.fn("CprUsageService.readGateway")(function* (
    connection: Connection,
    range: CprUsageInput["range"],
    now: number,
  ) {
    const hourly = range === "24h";
    const start = hourly
      ? now - DAY
      : Math.floor(now / DAY) * DAY - (range === "7d" ? 6 : 29) * DAY;
    const span = { startTime: iso(start), endTime: iso(now) };
    const usage = { ...span, kind: "usage" };
    const [dashboard, trend, summary, overview, diagnostics] = yield* Effect.all(
      [
        get(connection, "dashboard/summary", usage, Dashboard),
        get(connection, "dashboard/trend", usage, DashboardTrend),
        get(connection, "usage/records/summary", span, RecordSummary),
        get(connection, "usage/insights/overview", span, CostOverview),
        get(
          connection,
          "usage/insights/diagnostics",
          { ...span, dimension: "model" },
          ModelDiagnostics,
        ),
      ],
      { concurrency: "unbounded" },
    );
    const step = hourly ? HOUR : DAY;
    const byPeriod = new Map<string, CprUsageTotals>();
    for (const point of trend.points) {
      const bucket = iso(Math.floor(Date.parse(point.bucket) / step) * step);
      addTo(byPeriod, bucket, {
        ...EMPTY_TOTALS,
        requests: point.requestsValue,
        totalTokens: point.tokensValue,
      });
    }
    for (const point of overview.cost.points) {
      const bucket = iso(Math.floor(Date.parse(point.bucket) / step) * step);
      addTo(byPeriod, bucket, { ...EMPTY_TOTALS, costUsd: numeric(point.estimatedCost) });
    }
    const periods: Period[] = [...byPeriod]
      .map(([bucket, value]) => ({
        ...value,
        day: dayAt(Date.parse(bucket)),
        ...(hourly ? { hourStart: bucket } : {}),
      }))
      .sort((a, b) => (a.hourStart ?? a.day).localeCompare(b.hourStart ?? b.day));
    const models: Model[] = diagnostics.items.map((model) => ({
      model: model.key.trim() || model.name.trim(),
      requests: model.requestCount,
      totalTokens: model.totalTokens,
      costUsd: numeric(model.estimatedCost),
      tokens: null,
    }));
    return {
      window: windowFor(start, now, hourly),
      totals: {
        requests: summary.logicalRequests.requestCount,
        totalTokens: summary.logicalRequests.totalTokens ?? 0,
        costUsd: numeric(overview.cost.estimatedCost),
        tokens: tokenTotals(summary.logicalRequests),
      },
      cacheSavingsUsd: numeric(overview.cost.cacheSavings),
      periods,
      models,
      truncated: dashboard.analytics.state !== "ready" || models.length === 100,
    } satisfies CprUsageResult;
  });

  const usage = Effect.fn("CprUsageService.usage")(
    function* (input: CprUsageInput) {
      const connection: Connection = {
        ...(yield* saved(input.sourceId)),
        requestTimeout: "60 seconds",
      };
      const now = yield* Clock.currentTimeMillis;
      if (input.keyId === undefined) return yield* readGateway(connection, input.range, now);
      return yield* input.range === "24h"
        ? readKeyHours(connection, input.keyId, now)
        : readKeyDays(connection, input.keyId, input.range, now);
    },
    (effect) =>
      effect.pipe(
        Effect.timeoutOrElse({
          duration: "75 seconds",
          orElse: () => Effect.fail(new CprUsageError({ reason: "timeout" })),
        }),
      ),
  );

  return CprUsageService.of({ test, keys, usage });
});

export const layer = Layer.effect(CprUsageService, make);
