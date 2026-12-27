import { describe, expect, it } from "vite-plus/test";
import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";

import { providerClients } from "./providerDriverMeta";
import { deriveProviderSettingsFields } from "@t3tools/client-runtime/provider-settings-form";

describe("ProviderSettingsForm custom Antigravity orchestrator fields", () => {
  it("reveals Antigravity orchestrator customization fields when custom mode or custom model is selected", () => {
    const antigravity = providerClients.get(ProviderDriverKind.make("antigravity"));
    expect(antigravity).toBeDefined();

    const defaultKeys = deriveProviderSettingsFields(antigravity!, {}).map((field) => field.key);
    expect(defaultKeys).toContain("orchestratorMode");
    expect(defaultKeys).not.toContain("orchestratorPlannerModel");
    expect(defaultKeys).not.toContain("orchestratorPlannerCustomModel");

    const customModeKeys = deriveProviderSettingsFields(antigravity!, {
      orchestratorMode: "custom",
    }).map((field) => field.key);
    expect(customModeKeys).toContain("orchestratorPlannerModel");
    expect(customModeKeys).toContain("orchestratorPlannerEffort");
    expect(customModeKeys).toContain("orchestratorExecutorModel");
    expect(customModeKeys).toContain("orchestratorExecutorEffort");
    expect(customModeKeys).not.toContain("orchestratorPlannerCustomModel");

    const customModelKeys = deriveProviderSettingsFields(antigravity!, {
      orchestratorMode: "custom",
      orchestratorPlannerModel: "custom",
    }).map((field) => field.key);
    expect(customModelKeys).toContain("orchestratorPlannerCustomModel");
    expect(customModelKeys).not.toContain("orchestratorExecutorCustomModel");
  });
});
