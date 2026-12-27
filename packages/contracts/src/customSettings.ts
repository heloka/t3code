import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { ForwardCompatibleArray, TrimmedNonEmptyString, TrimmedString } from "./baseSchemas.ts";
import type { ProviderSettingsFormAnnotation, ProviderSettingsFormOption } from "./settings.ts";

export const MAX_PROMPT_SNIPPETS = 50;
export const MAX_PROMPT_SNIPPET_TITLE_LENGTH = 80;
export const MAX_PROMPT_SNIPPET_CONTENT_LENGTH = 8_000;

export const PromptSnippet = Schema.Struct({
  id: TrimmedNonEmptyString,
  title: TrimmedNonEmptyString.check(Schema.isMaxLength(MAX_PROMPT_SNIPPET_TITLE_LENGTH)),
  content: Schema.String.check(
    Schema.isMinLength(1),
    Schema.isMaxLength(MAX_PROMPT_SNIPPET_CONTENT_LENGTH),
  ),
});
export type PromptSnippet = typeof PromptSnippet.Type;

export const PromptSnippets = ForwardCompatibleArray(PromptSnippet).check(
  Schema.isMaxLength(MAX_PROMPT_SNIPPETS),
);
export type PromptSnippets = typeof PromptSnippets.Type;

export const CUSTOM_CLIENT_SETTINGS_FIELDS = {
  showComposerSessionStats: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  sessionRecap: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  promptSnippets: PromptSnippets.pipe(Schema.withDecodingDefault(Effect.succeed([]))),
};

const ANTIGRAVITY_ORCHESTRATOR_MODES = [
  { value: "", label: "Default (inherit agy CLI)" },
  { value: "custom", label: "Custom" },
  { value: "disabled", label: "Disabled" },
] as const satisfies ReadonlyArray<ProviderSettingsFormOption>;
const AntigravityOrchestratorMode = Schema.Literals(
  ANTIGRAVITY_ORCHESTRATOR_MODES.map((mode) => mode.value),
);

const ANTIGRAVITY_ORCHESTRATOR_MODELS = [
  { value: "", label: "Default (inherit agy CLI)" },
  { value: "gemini-4-neon", label: "Gemini 4 Neon" },
  { value: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen" },
  { value: "gemini-4-carbon", label: "Gemini 4 Carbon" },
  { value: "gemini-4-argon", label: "Gemini 4 Argon" },
  { value: "gemini-3.8-flash", label: "Gemini 3.8 Flash" },
  { value: "claude-opus-5-5", label: "Claude Opus 5.5" },
  { value: "claude-sonnet-5-5", label: "Claude Sonnet 5.5" },
  { value: "custom", label: "Custom model ID" },
] as const satisfies ReadonlyArray<ProviderSettingsFormOption>;
const AntigravityOrchestratorModel = Schema.Literals(
  ANTIGRAVITY_ORCHESTRATOR_MODELS.map((model) => model.value),
);

const ANTIGRAVITY_ORCHESTRATOR_EFFORTS = [
  { value: "", label: "Default" },
  { value: "none", label: "None" },
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
  { value: "xhigh", label: "Extra High" },
  { value: "max", label: "Max" },
] as const satisfies ReadonlyArray<ProviderSettingsFormOption>;
const AntigravityOrchestratorEffort = Schema.Literals(
  ANTIGRAVITY_ORCHESTRATOR_EFFORTS.map((effort) => effort.value),
);

const antigravityOrchestratorCustomFieldVisibility = {
  field: "orchestratorMode",
  values: ["custom"],
} satisfies ProviderSettingsFormAnnotation["visibleWhen"];
const antigravityOrchestratorPlannerCustomModelVisibility = {
  field: "orchestratorPlannerModel",
  values: ["custom"],
} satisfies ProviderSettingsFormAnnotation["visibleWhen"];
const antigravityOrchestratorExecutorCustomModelVisibility = {
  field: "orchestratorExecutorModel",
  values: ["custom"],
} satisfies ProviderSettingsFormAnnotation["visibleWhen"];

export const CUSTOM_ANTIGRAVITY_SETTINGS_FIELDS = {
  orchestratorMode: AntigravityOrchestratorMode.pipe(
    Schema.withDecodingDefault(Effect.succeed("" as const)),
    Schema.annotateKey({
      title: "Orchestrator",
      description:
        "Configure Antigravity Orchestrator (plan-and-execute) mode for this instance. Default inherits ~/.gemini/antigravity-cli/settings.json.",
      providerSettingsForm: {
        control: "select",
        options: ANTIGRAVITY_ORCHESTRATOR_MODES,
        clearWhenEmpty: "omit",
      },
    }),
  ),
  orchestratorPlannerModel: AntigravityOrchestratorModel.pipe(
    Schema.withDecodingDefault(Effect.succeed("" as const)),
    Schema.annotateKey({
      title: "Orchestrator planner model",
      description:
        "Planner model for Antigravity Orchestrator mode. Leave Default to inherit ~/.gemini/antigravity-cli/settings.json.",
      providerSettingsForm: {
        control: "select",
        options: ANTIGRAVITY_ORCHESTRATOR_MODELS,
        clearWhenEmpty: "omit",
        visibleWhen: antigravityOrchestratorCustomFieldVisibility,
      },
    }),
  ),
  orchestratorPlannerCustomModel: TrimmedString.pipe(
    Schema.withDecodingDefault(Effect.succeed("")),
    Schema.annotateKey({
      title: "Orchestrator planner custom model ID",
      description: "Exact Antigravity model slug used for the Orchestrator planner role.",
      providerSettingsForm: {
        placeholder: "e.g. gemini-4-neon",
        clearWhenEmpty: "omit",
        visibleWhen: antigravityOrchestratorPlannerCustomModelVisibility,
      },
    }),
  ),
  orchestratorPlannerEffort: AntigravityOrchestratorEffort.pipe(
    Schema.withDecodingDefault(Effect.succeed("" as const)),
    Schema.annotateKey({
      title: "Orchestrator planner effort",
      description: "Thinking effort for the Orchestrator planner role.",
      providerSettingsForm: {
        control: "select",
        options: ANTIGRAVITY_ORCHESTRATOR_EFFORTS,
        clearWhenEmpty: "omit",
        visibleWhen: antigravityOrchestratorCustomFieldVisibility,
      },
    }),
  ),
  orchestratorExecutorModel: AntigravityOrchestratorModel.pipe(
    Schema.withDecodingDefault(Effect.succeed("" as const)),
    Schema.annotateKey({
      title: "Orchestrator executor model",
      description: "Executor model for Antigravity Orchestrator mode.",
      providerSettingsForm: {
        control: "select",
        options: ANTIGRAVITY_ORCHESTRATOR_MODELS,
        clearWhenEmpty: "omit",
        visibleWhen: antigravityOrchestratorCustomFieldVisibility,
      },
    }),
  ),
  orchestratorExecutorCustomModel: TrimmedString.pipe(
    Schema.withDecodingDefault(Effect.succeed("")),
    Schema.annotateKey({
      title: "Orchestrator executor custom model ID",
      description: "Exact Antigravity model slug used for the Orchestrator executor role.",
      providerSettingsForm: {
        placeholder: "e.g. gemini-4-hydrogen",
        clearWhenEmpty: "omit",
        visibleWhen: antigravityOrchestratorExecutorCustomModelVisibility,
      },
    }),
  ),
  orchestratorExecutorEffort: AntigravityOrchestratorEffort.pipe(
    Schema.withDecodingDefault(Effect.succeed("" as const)),
    Schema.annotateKey({
      title: "Orchestrator executor effort",
      description: "Thinking effort for the Orchestrator executor role.",
      providerSettingsForm: {
        control: "select",
        options: ANTIGRAVITY_ORCHESTRATOR_EFFORTS,
        clearWhenEmpty: "omit",
        visibleWhen: antigravityOrchestratorCustomFieldVisibility,
      },
    }),
  ),
};

export const CUSTOM_ANTIGRAVITY_SETTINGS_ORDER = [
  "orchestratorMode",
  "orchestratorPlannerModel",
  "orchestratorPlannerCustomModel",
  "orchestratorPlannerEffort",
  "orchestratorExecutorModel",
  "orchestratorExecutorCustomModel",
  "orchestratorExecutorEffort",
] as const;
