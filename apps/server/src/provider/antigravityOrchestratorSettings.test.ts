import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { prepareAntigravityProfile } from "./antigravityAuthSupport.ts";

const decodeJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Unknown));

it.layer(NodeServices.layer)("Antigravity orchestrator profile settings", (it) => {
  it.effect(
    "inherits, customizes, disables, and resets orchestrator settings in profile settings.json",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const temporaryDirectory = yield* fs.makeTempDirectoryScoped();
        const isolatedHome = yield* fs.makeTempDirectoryScoped();
        const cliDir = path.join(isolatedHome, ".gemini", "antigravity-cli");
        const cliSettingsPath = path.join(cliDir, "settings.json");
        yield* fs.makeDirectory(cliDir, { recursive: true });
        yield* fs.writeFileString(
          cliSettingsPath,
          JSON.stringify({
            orchestrator: {
              enabled: true,
              planner: { model: "gemini-4-neon", effort: "high" },
              executor: { model: "gemini-4-hydrogen", effort: "medium" },
            },
          }),
        );

        const inherited = yield* prepareAntigravityProfile({
          profileDirectory: temporaryDirectory,
          userHome: isolatedHome,
        });
        const settingsPath = path.join(inherited.acpDirectory, "settings.json");
        expect(decodeJson(yield* fs.readFileString(settingsPath))).toEqual({
          auth: { type: "oauth-personal" },
          orchestrator: {
            enabled: true,
            planner: { model: "gemini-4-neon", effort: "high" },
            executor: { model: "gemini-4-hydrogen", effort: "medium" },
          },
        });

        yield* prepareAntigravityProfile({
          profileDirectory: temporaryDirectory,
          userHome: isolatedHome,
          orchestrator: {
            mode: "custom",
            plannerModel: "custom",
            plannerCustomModel: "gemini-4-argon",
            plannerEffort: "max",
            executorModel: "custom",
            executorCustomModel: "   ",
            executorEffort: "low",
          },
        });
        expect(decodeJson(yield* fs.readFileString(settingsPath))).toEqual({
          auth: { type: "oauth-personal" },
          orchestrator: {
            enabled: true,
            planner: { model: "gemini-4-argon", effort: "max" },
            executor: { model: "gemini-4-hydrogen", effort: "low" },
          },
        });

        yield* prepareAntigravityProfile({
          profileDirectory: temporaryDirectory,
          userHome: isolatedHome,
          orchestrator: {
            mode: "disabled",
            plannerModel: "gemini-4-neon",
          },
        });
        expect(decodeJson(yield* fs.readFileString(settingsPath))).toEqual({
          auth: { type: "oauth-personal" },
          orchestrator: { enabled: false },
        });

        yield* fs.writeFileString(
          cliSettingsPath,
          JSON.stringify({ orchestrator: { enabled: false } }),
        );
        yield* prepareAntigravityProfile({
          profileDirectory: temporaryDirectory,
          userHome: isolatedHome,
          orchestrator: { mode: "", plannerModel: "gemini-4-neon" },
        });
        expect(decodeJson(yield* fs.readFileString(settingsPath))).toEqual({
          auth: { type: "oauth-personal" },
          orchestrator: { enabled: false },
        });

        // Resetting back to Default clears previous profile overrides when global CLI has none.
        yield* fs.remove(cliSettingsPath);
        yield* prepareAntigravityProfile({
          profileDirectory: temporaryDirectory,
          userHome: isolatedHome,
          orchestrator: {
            mode: "custom",
            plannerModel: "gemini-4-neon",
            plannerEffort: "high",
          },
        });
        expect(decodeJson(yield* fs.readFileString(settingsPath))).toEqual({
          auth: { type: "oauth-personal" },
          orchestrator: {
            enabled: true,
            planner: { model: "gemini-4-neon", effort: "high" },
          },
        });

        yield* prepareAntigravityProfile({
          profileDirectory: temporaryDirectory,
          userHome: isolatedHome,
          orchestrator: { mode: "" },
        });
        expect(decodeJson(yield* fs.readFileString(settingsPath))).toEqual({
          auth: { type: "oauth-personal" },
        });
      }),
  );
});
