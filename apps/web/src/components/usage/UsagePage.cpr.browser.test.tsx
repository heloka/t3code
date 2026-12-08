import {
  EnvironmentId,
  UsageDay,
  UsageLimitSourceId,
  type CprUsageRange,
  type CprUsageResult,
} from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import type { ReactNode } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";

const actions = vi.hoisted(() => ({ refresh: vi.fn(), read: vi.fn(), local: vi.fn() }));

vi.mock(import("../AppRouteModal"), async (original) => ({
  ...(await original()),
  AppRouteModal: ({ children }: { children: ReactNode }) => <main>{children}</main>,
  AppRouteModalClose: () => <span />,
}));
vi.mock(import("../../state/cprUsage"), async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    cprHubsAtom: Atom.make([
      {
        environmentId: "environment" as EnvironmentId,
        sourceId: "hub" as UsageLimitSourceId,
        endpoint: "https://hub.example",
        label: "Team CPR",
      },
    ]),
    cprUsage: null as never,
    useCprUsage: ((hub: unknown, range: CprUsageRange, keyId: string | undefined) => {
      if (hub) actions.read(range, keyId);
      return {
        keys: AsyncResult.success({
          items: [{ id: "client-a", name: "Client A" }],
          truncated: false,
        }),
        usage: hub ? AsyncResult.success(reply(keyId)) : AsyncResult.initial(),
        refresh: actions.refresh,
      };
    }) as never,
  };
});
vi.mock(import("../../state/usage"), async (original) => ({
  ...(await original()),
  useUsage: ((_input: unknown, _selection: unknown, _hidden: unknown, enabled: boolean) => {
    actions.local(enabled);
    return {
      merged: emptyUsage,
      environments: [],
      selectedEnvironments: [],
      shown: null,
      isPartial: false,
      refresh: vi.fn(),
    };
  }) as never,
}));
vi.mock(import("../../state/presentation"), async (original) => {
  const actual = await original();
  const empty = Atom.make(new Map());
  return {
    ...actual,
    environmentPresentations: {
      ...actual.environmentPresentations,
      presentationsAtom: empty,
      presentationsWithProvidersAtom: empty,
    } as never,
  };
});
vi.mock(import("./usagePagePreferences"), () => ({
  readUsagePagePreferences: () => ({ windowDays: 90, metric: "tokens" }),
  saveUsagePagePreferences: () => undefined,
}));

import { mergeUsage } from "@t3tools/shared/usageMerge";
import { USAGE_CONTRACT_VERSION } from "@t3tools/contracts";
import { UsagePage } from "./UsagePage";

const emptyUsage = mergeUsage([], USAGE_CONTRACT_VERSION);

function reply(keyId: string | undefined): CprUsageResult {
  const day = UsageDay.make("2026-07-24");
  const totals = {
    requests: keyId ? 1 : 2,
    totalTokens: keyId ? 100 : 300,
    costUsd: 0.7,
    tokens: null,
  };
  return {
    window: { sinceDay: day, untilDay: day, timeZone: "UTC", resolution: "day" },
    totals,
    cacheSavingsUsd: null,
    periods: [{ day, ...totals }],
    models: [{ model: keyId ? "Client model" : "Gateway model", ...totals }],
    truncated: false,
  };
}

it("keeps CPR and session usage isolated, falls back to 30 days, and switches and refreshes keys", async () => {
  actions.refresh.mockResolvedValue(undefined);
  await using screen = await render(<UsagePage />);
  await expect
    .element(screen.getByRole("button", { name: "Usage source" }))
    .toHaveTextContent("Local sessions");
  await screen.getByRole("button", { name: "Usage source" }).click();
  await page.getByRole("menuitemcheckbox", { name: "Team CPR" }).click();
  await expect.element(screen.getByText("Gateway model", { exact: true })).toBeVisible();
  expect(actions.read).toHaveBeenLastCalledWith("30d", undefined);
  expect(actions.local).toHaveBeenLastCalledWith(false);
  await expect.element(screen.getByText("2 requests", { exact: true })).toBeVisible();

  await screen.getByRole("button", { name: "Client key" }).click();
  await page.getByRole("menuitemcheckbox", { name: "Client A" }).click();
  await expect.element(screen.getByText("Client model", { exact: true })).toBeVisible();
  expect(actions.read).toHaveBeenLastCalledWith("30d", "client-a");
  await screen.getByRole("button", { name: "Refresh usage" }).click();
  expect(actions.refresh).toHaveBeenCalledTimes(1);

  await screen.getByRole("button", { name: "Usage source" }).click();
  await page.getByRole("menuitemcheckbox", { name: "Local sessions" }).click();
  await expect.element(screen.getByText("Connect an environment to see usage.")).toBeVisible();
  expect(actions.local).toHaveBeenLastCalledWith(true);
});
