import {
  CprUsageError,
  normalizeCprEndpoint,
  UsageLimitSourceId,
  WS_METHODS,
  type CprHubInput,
  type CprUsageInput,
  type CprUsageRange,
  type CprUsageResult,
  type EnvironmentId,
  type ServerSettings,
} from "@t3tools/contracts";
import type { MergedUsage } from "@t3tools/shared/usageMerge";
import { msg } from "gt-i18n";
import * as Schema from "effect/Schema";
import { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { requestGuarded } from "../rpc/client.ts";
import { createEnvironmentQueryAtomFamily, createEnvironmentRpcCommand } from "./runtime.ts";

interface CprHub {
  readonly endpoint: string;
  readonly label: string;
  readonly sourceId: UsageLimitSourceId;
  readonly environmentId: EnvironmentId;
}

export function collectCprHubs(
  environments: Iterable<{
    readonly environmentId: EnvironmentId;
    readonly connected: boolean;
    readonly sources: ServerSettings["usageLimitSources"];
  }>,
): readonly CprHub[] {
  const hubs = new Map<string, CprHub & { readonly connected: boolean }>();
  for (const { environmentId, connected, sources } of environments) {
    for (const [id, source] of Object.entries(sources)) {
      if (source.kind !== "cpr" || !source.enabled) continue;
      const endpoint = normalizeCprEndpoint(source.url);
      if (endpoint === null) continue;
      const previous = hubs.get(endpoint);
      if (previous && (previous.connected || !connected)) continue;
      hubs.set(endpoint, {
        endpoint,
        environmentId,
        connected,
        sourceId: UsageLimitSourceId.make(id),
        label: source.label ?? new URL(endpoint).host,
      });
    }
  }
  return [...hubs.values()];
}

export function cprRangeForDays(days: number): CprUsageRange {
  return days === 1 ? "24h" : days === 7 ? "7d" : "30d";
}

export function createCprUsageAtoms<R, E>(runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>) {
  return {
    keys: createEnvironmentQueryAtomFamily(runtime, {
      label: "environment-data:cpr:keys",
      idleTtlMs: 0,
      execute: (input: CprHubInput) => requestGuarded(WS_METHODS.serverGetCprKeys, input),
    }),
    usage: createEnvironmentQueryAtomFamily(runtime, {
      label: "environment-data:cpr:usage",
      idleTtlMs: 0,
      execute: (input: CprUsageInput) => requestGuarded(WS_METHODS.serverGetCprUsage, input),
    }),
    test: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:cpr:test",
      tag: WS_METHODS.serverTestCprHub,
    }),
  };
}

const emptyTokens = {
  uncachedInputTokens: 0,
  cachedInputTokens: 0,
  cacheCreationTokens: 0,
  outputTokens: 0,
  reasoningTokens: 0,
};

export function cprMergedUsage(result: CprUsageResult, unknownModelLabel: string): MergedUsage {
  const { totals } = result;
  const costUsd = totals.costUsd ?? 0;
  const chartPeriods = result.periods.map((period) => ({
    ...period,
    costUsd: period.costUsd ?? 0,
    // The native chart uses one series slot for gateway-wide totals.
    byProvider: new Map([
      ["codex" as const, { costUsd: period.costUsd ?? 0, totalTokens: period.totalTokens }],
    ]),
  }));
  return {
    ...(totals.tokens ?? emptyTokens),
    costUsd,
    totalTokens: totals.totalTokens,
    records: totals.requests,
    sessions: 0,
    providers: [
      {
        provider: "codex",
        costUsd,
        records: totals.requests,
        sessions: 0,
        totalTokens: totals.totalTokens,
        costShare: costUsd > 0 ? 1 : 0,
        tokenShare: totals.totalTokens > 0 ? 1 : 0,
      },
    ],
    daily: chartPeriods.filter((period) => period.hourStart === undefined),
    hourly: chartPeriods.flatMap((period) =>
      period.hourStart === undefined ? [] : [{ ...period, hourStart: period.hourStart }],
    ),
    models: result.models
      .map((model) => ({
        model: model.model || unknownModelLabel,
        provider: "codex" as const,
        costUsd: model.costUsd ?? 0,
        totalTokens: model.totalTokens,
        tokens: model.tokens ?? emptyTokens,
        records: model.requests,
        unpricedRecords: model.costUsd === null ? model.requests : 0,
        unpricedTokens: model.costUsd === null ? model.totalTokens : 0,
        costShare: costUsd > 0 ? (model.costUsd ?? 0) / costUsd : 0,
        tokenShare: totals.totalTokens > 0 ? model.totalTokens / totals.totalTokens : 0,
      }))
      .sort((a, b) => b.costUsd - a.costUsd || b.totalTokens - a.totalTokens),
    costQuality: {
      providerReportedShare: 0,
      modelPricedShare: 0,
      unpricedShare: 0,
      cacheSavingsUsd: result.cacheSavingsUsd ?? 0,
    },
    categoryCost: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, unsplit: costUsd },
    speedCost: { standard: 0, fast: 0, ultrafast: 0, premium: 0 },
    duplicateSources: [],
    contributingEnvironments: [],
    contractMismatches: [],
  };
}

const isCprError = Schema.is(CprUsageError);

export function cprErrorMessage(error: unknown) {
  switch (isCprError(error) ? error.reason : undefined) {
    case "missingHub":
      return msg("This CPR hub is missing or disabled.");
    case "invalidUrl":
      return msg("Enter a valid CPR hub URL without credentials, a query, or a fragment.");
    case "missingKey":
      return msg("Enter a valid Admin API key or check the saved secret.");
    case "authentication":
      return msg("CPR rejected the Admin API key.");
    case "network":
      return msg("Could not reach the CPR hub from this environment.");
    case "timeout":
      return msg("The CPR hub did not respond in time.");
    case "invalidResponse":
      return msg("The CPR hub returned an unexpected response.");
    default:
      return msg("Could not read usage from the CPR hub.");
  }
}
