import type { ServerProvider } from "@t3tools/contracts/server";
import {
  collectLimitAccounts,
  collectLimitPools,
  displayLimitWindows,
  type LimitAccount,
  type LimitPool,
  type LimitPoolWindow,
  type LimitPresentations,
} from "@t3tools/shared/usageLimits";

export interface ComposerLimitPoolSummary {
  readonly driver: ServerProvider["driver"];
  readonly pool: LimitPool;
  readonly accounts: readonly LimitAccount[];
  readonly windows: readonly LimitPoolWindow[];
  readonly geminiOnly: boolean;
  readonly tightestWindow: LimitPoolWindow;
}

export interface ComposerUsageLimitsSummary {
  readonly pools: readonly ComposerLimitPoolSummary[];
  readonly triggerPool: ComposerLimitPoolSummary;
  readonly triggerWindow: LimitPoolWindow;
}

export function isAntigravityGeminiWindow(window: Pick<LimitPoolWindow, "id" | "label">): boolean {
  const id = window.id.toLowerCase();
  if (id === "gemini" || id.startsWith("gemini-")) return true;
  const separator = window.label.indexOf(" · ");
  const group = (separator > 0 ? window.label.slice(0, separator) : window.label)
    .trim()
    .toLowerCase();
  return group.startsWith("gemini");
}

export function stripPoolWindowPrefix(label: string): string {
  const separator = label.indexOf(" · ");
  if (separator <= 0) return label;
  const suffix = label.slice(separator + 3).trim();
  return suffix.length > 0 ? suffix : label;
}

function pickTightestWindow(windows: readonly LimitPoolWindow[]): LimitPoolWindow {
  let tightest = windows[0]!;
  for (let index = 1; index < windows.length; index += 1) {
    const candidate = windows[index]!;
    if (candidate.remainingPercent < tightest.remainingPercent) {
      tightest = candidate;
    }
  }
  return tightest;
}

export function deriveComposerUsageLimits(
  presentations: LimitPresentations,
  activeDriver: ServerProvider["driver"] | null,
  now: number,
): ComposerUsageLimitsSummary | null {
  const rawPools = collectLimitPools(collectLimitAccounts(presentations), now);
  if (rawPools.length === 0) return null;

  const summaries: ComposerLimitPoolSummary[] = [];
  for (const pool of rawPools) {
    const displayed = displayLimitWindows(pool);
    if (displayed.length === 0) continue;
    let windows = displayed;
    let geminiOnly = false;
    if (pool.driver === "antigravity") {
      const geminiWindows = displayed.filter(isAntigravityGeminiWindow);
      if (geminiWindows.length > 0) {
        windows = geminiWindows;
        geminiOnly = true;
      }
    }
    summaries.push({
      driver: pool.driver,
      pool,
      accounts: pool.accounts,
      windows,
      geminiOnly,
      tightestWindow: pickTightestWindow(windows),
    });
  }
  if (summaries.length === 0) return null;

  // Hoist the active thread's provider first so the popover opens on the most relevant pool.
  const ordered =
    activeDriver === null
      ? summaries
      : [
          ...summaries.filter((entry) => entry.driver === activeDriver),
          ...summaries.filter((entry) => entry.driver !== activeDriver),
        ];

  const triggerPool =
    (activeDriver !== null ? ordered.find((entry) => entry.driver === activeDriver) : undefined) ??
    ordered.find((entry) => entry.driver === "antigravity") ??
    ordered[0]!;

  return {
    pools: ordered,
    triggerPool,
    triggerWindow: triggerPool.tightestWindow,
  };
}
