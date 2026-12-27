import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import type * as Path from "effect/Path";

export interface AntigravityOrchestratorConfig {
  readonly mode?: "" | "custom" | "disabled";
  readonly plannerModel?: string;
  readonly plannerCustomModel?: string;
  readonly plannerEffort?: string;
  readonly executorModel?: string;
  readonly executorCustomModel?: string;
  readonly executorEffort?: string;
}

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const readOrchestratorSetting = (
  fs: FileSystem.FileSystem,
  settingsPath: string,
): Effect.Effect<Record<string, unknown> | undefined> =>
  fs.readFileString(settingsPath).pipe(
    Effect.map((content) => {
      try {
        const parsed: unknown = JSON.parse(content);
        if (isPlainRecord(parsed) && isPlainRecord(parsed.orchestrator)) {
          return parsed.orchestrator;
        }
      } catch {
        // Ignore malformed settings files.
      }
      return undefined;
    }),
    Effect.orElseSucceed(() => undefined),
  );

const resolveOrchestratorModel = (model?: string, customModel?: string): string | undefined => {
  const selected = model?.trim() ?? "";
  if (!selected) return undefined;
  if (selected === "custom") {
    const custom = customModel?.trim() ?? "";
    return custom || undefined;
  }
  return selected;
};

const mergeOrchestratorSetting = (
  base: Record<string, unknown> | undefined,
  override?: AntigravityOrchestratorConfig,
): Record<string, unknown> | undefined => {
  if (!override || override.mode === "") return base;
  if (override.mode === "disabled") {
    return { enabled: false };
  }
  const plannerModel = resolveOrchestratorModel(override.plannerModel, override.plannerCustomModel);
  const plannerEffort = override.plannerEffort?.trim() || undefined;
  const executorModel = resolveOrchestratorModel(
    override.executorModel,
    override.executorCustomModel,
  );
  const executorEffort = override.executorEffort?.trim() || undefined;
  const hasOverride = Boolean(plannerModel || plannerEffort || executorModel || executorEffort);
  if (override.mode !== "custom" && !hasOverride) return base;
  const baseObj = base ?? {};
  const basePlanner = isPlainRecord(baseObj.planner) ? baseObj.planner : {};
  const baseExecutor = isPlainRecord(baseObj.executor) ? baseObj.executor : {};
  const planner = {
    ...basePlanner,
    ...(plannerModel ? { model: plannerModel } : {}),
    ...(plannerEffort ? { effort: plannerEffort } : {}),
  };
  const executor = {
    ...baseExecutor,
    ...(executorModel ? { model: executorModel } : {}),
    ...(executorEffort ? { effort: executorEffort } : {}),
  };
  return {
    ...baseObj,
    enabled: true,
    ...(Object.keys(planner).length > 0 ? { planner } : {}),
    ...(Object.keys(executor).length > 0 ? { executor } : {}),
  };
};

export const resolveAntigravityOrchestratorProfileSetting = (
  fs: FileSystem.FileSystem,
  path: Path.Path,
  userHome: string,
  override?: AntigravityOrchestratorConfig,
): Effect.Effect<Record<string, unknown> | undefined> =>
  readOrchestratorSetting(
    fs,
    path.join(userHome, ".gemini", "antigravity-cli", "settings.json"),
  ).pipe(Effect.map((base) => mergeOrchestratorSetting(base, override)));
