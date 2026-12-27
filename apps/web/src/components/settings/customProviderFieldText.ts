import { msg, type Msg } from "gt-react";

export const CUSTOM_PACKAGE_FIELD_TEXT: ReadonlyArray<readonly [string, string | Msg]> = [
  ["Orchestrator", msg("Orchestrator")],
  ["Orchestrator planner model", msg("Orchestrator planner model")],
  ["Orchestrator planner custom model ID", msg("Orchestrator planner custom model ID")],
  ["Orchestrator planner effort", msg("Orchestrator planner effort")],
  ["Orchestrator executor model", msg("Orchestrator executor model")],
  ["Orchestrator executor custom model ID", msg("Orchestrator executor custom model ID")],
  ["Orchestrator executor effort", msg("Orchestrator executor effort")],
  [
    "Configure Antigravity Orchestrator (plan-and-execute) mode for this instance. Default inherits ~/.gemini/antigravity-cli/settings.json.",
    msg(
      "Configure Antigravity Orchestrator (plan-and-execute) mode for this instance. Default inherits ~/.gemini/antigravity-cli/settings.json.",
    ),
  ],
  [
    "Planner model for Antigravity Orchestrator mode. Leave Default to inherit ~/.gemini/antigravity-cli/settings.json.",
    msg(
      "Planner model for Antigravity Orchestrator mode. Leave Default to inherit ~/.gemini/antigravity-cli/settings.json.",
    ),
  ],
  [
    "Exact Antigravity model slug used for the Orchestrator planner role.",
    msg("Exact Antigravity model slug used for the Orchestrator planner role."),
  ],
  [
    "Thinking effort for the Orchestrator planner role.",
    msg("Thinking effort for the Orchestrator planner role."),
  ],
  [
    "Executor model for Antigravity Orchestrator mode.",
    msg("Executor model for Antigravity Orchestrator mode."),
  ],
  [
    "Exact Antigravity model slug used for the Orchestrator executor role.",
    msg("Exact Antigravity model slug used for the Orchestrator executor role."),
  ],
  [
    "Thinking effort for the Orchestrator executor role.",
    msg("Thinking effort for the Orchestrator executor role."),
  ],
  ["Default (inherit agy CLI)", msg("Default (inherit agy CLI)")],
  ["Custom", msg({ context: "option, custom orchestrator configuration" })`Custom`],
  ["Disabled", msg({ context: "option, feature disabled" })`Disabled`],
  ["Custom model ID", msg("Custom model ID")],
  ["Default", msg({ context: "option, inherit default value" })`Default`],
  ["None", msg({ context: "option, reasoning effort none" })`None`],
  ["Low", msg({ context: "option, reasoning effort low" })`Low`],
  ["Medium", msg({ context: "option, reasoning effort medium" })`Medium`],
  ["High", msg({ context: "option, reasoning effort high" })`High`],
  ["Extra High", msg({ context: "option, reasoning effort extra high" })`Extra High`],
  ["Max", msg({ context: "option, reasoning effort max" })`Max`],
  ["e.g. gemini-4-neon", msg("e.g. gemini-4-neon")],
  ["e.g. gemini-4-hydrogen", msg("e.g. gemini-4-hydrogen")],
];
