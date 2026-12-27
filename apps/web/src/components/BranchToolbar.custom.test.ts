import { describe, expect, it } from "vite-plus/test";

import { shouldShowComposerContextStrip } from "./BranchToolbar.logic";

describe("shouldShowComposerContextStrip", () => {
  it("keeps the strip visible in active threads when session stats or centered footer apply", () => {
    expect(
      shouldShowComposerContextStrip({
        isDraftHeroState: false,
        persistInActiveThreads: false,
        hasActiveProject: true,
        workspaceModesOffered: false,
        showEnvironmentIndicator: false,
        showSessionStats: true,
      }),
    ).toBe(true);
    expect(
      shouldShowComposerContextStrip({
        isDraftHeroState: false,
        persistInActiveThreads: false,
        hasActiveProject: true,
        workspaceModesOffered: true,
        showEnvironmentIndicator: true,
        showSessionStats: false,
      }),
    ).toBe(false);
  });
});
