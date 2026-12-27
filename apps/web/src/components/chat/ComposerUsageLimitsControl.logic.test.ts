import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { type ServerProvider } from "@t3tools/contracts/server";
import type { LimitPresentations } from "@t3tools/shared/usageLimits";
import { describe, expect, it } from "vite-plus/test";

import {
  deriveComposerUsageLimits,
  isAntigravityGeminiWindow,
  stripPoolWindowPrefix,
} from "./ComposerUsageLimitsControl.logic";

const NOW = Date.parse("2026-12-09T12:00:00Z");
const ENV_ID = EnvironmentId.make("env-1");
const ANTIGRAVITY = ProviderDriverKind.make("antigravity");
const CODEX = ProviderDriverKind.make("codex");
const PI = ProviderDriverKind.make("pi");

function makeProvider(
  instanceId: string,
  driver: ServerProvider["driver"],
  displayName: string,
  email: string,
  windows: NonNullable<ServerProvider["usageLimits"]>["windows"],
): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(instanceId),
    driver,
    displayName,
    enabled: true,
    installed: true,
    status: "ready",
    auth: { status: "authenticated", email },
    models: [],
    slashCommands: [],
    skills: [],
    usageLimits: {
      checkedAt: "2026-12-09T11:55:00Z",
      windows,
    },
  } as unknown as ServerProvider;
}

function makePresentations(providers: readonly ServerProvider[]): LimitPresentations {
  return new Map([
    [
      ENV_ID,
      {
        entry: { target: { label: "Local" } },
        serverConfig: { providers, usageLimitSources: [] },
      },
    ],
  ]);
}

describe("ComposerUsageLimitsControl.logic", () => {
  it("merges multiple Antigravity accounts and filters to Gemini windows only", () => {
    const presentations = makePresentations([
      makeProvider("agy-1", ANTIGRAVITY, "agy1", "agy1@example.com", [
        { id: "gemini-5h", kind: "session", label: "Gemini Models · 5-hour", usedPercent: 0 },
        { id: "gemini-weekly", kind: "weekly", label: "Gemini Models · Weekly", usedPercent: 20 },
        {
          id: "3p-5h",
          kind: "session",
          label: "Claude and GPT models · 5-hour",
          usedPercent: 100,
        },
        {
          id: "3p-weekly",
          kind: "weekly",
          label: "Claude and GPT models · Weekly",
          usedPercent: 95,
        },
      ]),
      makeProvider("agy-2", ANTIGRAVITY, "agy2", "agy2@example.com", [
        { id: "gemini-5h", kind: "session", label: "Gemini Models · 5-hour", usedPercent: 20 },
        { id: "gemini-weekly", kind: "weekly", label: "Gemini Models · Weekly", usedPercent: 60 },
        {
          id: "3p-5h",
          kind: "session",
          label: "Claude and GPT models · 5-hour",
          usedPercent: 100,
        },
      ]),
      makeProvider("codex-1", CODEX, "Codex", "codex@example.com", [
        { id: "secondary", kind: "weekly", label: "Weekly", usedPercent: 91 },
      ]),
    ]);

    const agyActive = deriveComposerUsageLimits(presentations, ANTIGRAVITY, NOW);
    expect(agyActive).not.toBeNull();
    expect(agyActive!.pools.map((pool) => pool.driver)).toEqual([ANTIGRAVITY, CODEX]);

    const agyPool = agyActive!.pools[0]!;
    expect(agyPool.geminiOnly).toBe(true);
    expect(agyPool.accounts).toHaveLength(2);
    expect(agyPool.windows.map((window) => [window.id, window.remainingPercent])).toEqual([
      ["gemini-5h", 90],
      ["gemini-weekly", 60],
    ]);
    // 3p buckets at 0% / 5% must not pull down the Gemini trigger percentage.
    expect(agyActive!.triggerPool.driver).toBe(ANTIGRAVITY);
    expect(agyActive!.triggerWindow.id).toBe("gemini-weekly");
    expect(agyActive!.triggerWindow.remainingPercent).toBe(60);

    const codexActive = deriveComposerUsageLimits(presentations, CODEX, NOW);
    expect(codexActive!.pools.map((pool) => pool.driver)).toEqual([CODEX, ANTIGRAVITY]);
    expect(codexActive!.triggerPool.driver).toBe(CODEX);
    expect(codexActive!.triggerWindow.remainingPercent).toBe(9);

    // Providers without subscription limits fall back to Antigravity Gemini pool.
    const piActive = deriveComposerUsageLimits(presentations, PI, NOW);
    expect(piActive!.triggerPool.driver).toBe(ANTIGRAVITY);
    expect(piActive!.triggerWindow.remainingPercent).toBe(60);
  });

  it("falls back to non-Gemini Antigravity windows when no Gemini window is reported", () => {
    const presentations = makePresentations([
      makeProvider("agy-1", ANTIGRAVITY, "agy1", "agy1@example.com", [
        { id: "3p-5h", kind: "session", label: "Claude and GPT models · 5-hour", usedPercent: 40 },
      ]),
    ]);

    const summary = deriveComposerUsageLimits(presentations, ANTIGRAVITY, NOW);
    expect(summary).not.toBeNull();
    expect(summary!.triggerPool.geminiOnly).toBe(false);
    expect(summary!.triggerWindow.id).toBe("3p-5h");
    expect(summary!.triggerWindow.remainingPercent).toBe(60);
  });

  it("returns null when no provider reports limits", () => {
    expect(deriveComposerUsageLimits(makePresentations([]), ANTIGRAVITY, NOW)).toBeNull();
  });

  it("identifies Gemini windows and strips redundant group prefixes", () => {
    expect(isAntigravityGeminiWindow({ id: "gemini-5h", label: "Gemini Models · 5-hour" })).toBe(
      true,
    );
    expect(isAntigravityGeminiWindow({ id: "custom-1", label: "Gemini · Weekly" })).toBe(true);
    expect(
      isAntigravityGeminiWindow({ id: "3p-5h", label: "Claude and GPT models · 5-hour" }),
    ).toBe(false);
    expect(stripPoolWindowPrefix("Gemini Models · 5-hour")).toBe("5-hour");
    expect(stripPoolWindowPrefix("Weekly")).toBe("Weekly");
  });
});
