import {
  EnvironmentId,
  UsageDay,
  UsageLimitSourceId,
  type UsageLimitSourceConfig,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import { collectCprHubs, cprMergedUsage, cprRangeForDays } from "./cprUsage.ts";

describe("CPR usage state", () => {
  const remote = EnvironmentId.make("remote");
  const local = EnvironmentId.make("local");
  const hub = (url: string, enabled = true): UsageLimitSourceConfig => ({
    url,
    kind: "cpr",
    enabled,
    managementKey: "",
  });

  it("deduplicates normalized endpoints, prefers a connected route, and retains different subpaths", () => {
    const hubs = collectCprHubs([
      {
        environmentId: remote,
        connected: false,
        sources: { [UsageLimitSourceId.make("offline")]: hub("https://CPR.example:443/team/") },
      },
      {
        environmentId: local,
        connected: true,
        sources: {
          [UsageLimitSourceId.make("first")]: { ...hub("https://cpr.example/team"), label: "Team" },
          [UsageLimitSourceId.make("second")]: hub("https://cpr.example/other"),
          [UsageLimitSourceId.make("disabled")]: hub("https://disabled.example", false),
          [UsageLimitSourceId.make("quota")]: { ...hub("https://quota.example"), kind: "cliproxy" },
        },
      },
    ]);
    expect(hubs).toMatchObject([
      {
        endpoint: "https://cpr.example/team",
        environmentId: local,
        sourceId: "first",
        label: "Team",
      },
      { endpoint: "https://cpr.example/other", environmentId: local, sourceId: "second" },
    ]);
  });

  it("limits CPR to 30 days and keeps aggregate, model, and trend dimensions from summing together", () => {
    const day = UsageDay.make("2026-07-24");
    const totals = { requests: 2, costUsd: 1, totalTokens: 400, tokens: null };
    const merged = cprMergedUsage(
      {
        window: { sinceDay: day, untilDay: day, timeZone: "UTC" },
        totals,
        cacheSavingsUsd: null,
        periods: [{ ...totals, day }],
        models: [{ ...totals, model: "gpt-example" }],
        truncated: false,
      },
      "Unknown model",
    );
    expect([1, 7, 30, 90].map(cprRangeForDays)).toEqual(["24h", "7d", "30d", "30d"]);
    expect(merged).toMatchObject({ totalTokens: 400, records: 2, sessions: 0, costUsd: 1 });
    expect(merged.models).toMatchObject([
      { model: "gpt-example", totalTokens: 400, tokenShare: 1 },
    ]);
    expect(merged.daily).toMatchObject([{ day, totalTokens: 400 }]);
  });
});
