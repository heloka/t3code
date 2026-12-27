#!/usr/bin/env node
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const ROOT = NodePath.resolve(import.meta.dirname, "..");
const WEB_DIR = NodePath.join(ROOT, "apps/web");
const TRANSLATIONS_DIR = NodePath.join(WEB_DIR, "src/i18n/translations");
const OVERRIDES_PATH = NodePath.join(ROOT, "custom/i18n-overrides.json");

function readJson(filePath) {
  return JSON.parse(NodeFS.readFileSync(filePath, "utf8"));
}

function runOrThrow(command, args, cwd) {
  const result = NodeChildProcess.spawnSync(command, args, {
    cwd,
    stdio: "inherit",
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(" ")} exited with status ${result.status}`);
  }
}

const overrides = readJson(OVERRIDES_PATH);
const overrideKeys = new Set(Object.keys(overrides));
const enPath = NodePath.join(TRANSLATIONS_DIR, "en.json");

// Capture upstream key order before `gt generate` inserts new keys inline.
const preGenerateKeys = Object.keys(readJson(enPath)).filter((key) => !overrideKeys.has(key));
const preGenerateKeySet = new Set(preGenerateKeys);

runOrThrow(process.execPath, ["node_modules/gt/bin/main.js", "generate"], WEB_DIR);

const generatedEn = readJson(enPath);
const generatedKeys = Object.keys(generatedEn);
const generatedKeySet = new Set(generatedKeys);

const baseOrder = preGenerateKeys.filter((key) => generatedKeySet.has(key));
const tailKeys = generatedKeys.filter((key) => !preGenerateKeySet.has(key)).toSorted();
const finalKeyOrder = [...baseOrder, ...tailKeys];

const files = NodeFS.readdirSync(TRANSLATIONS_DIR)
  .filter((name) => name.endsWith(".json"))
  .toSorted();

let appliedOverrides = 0;
for (const file of files) {
  const locale = file.slice(0, -".json".length);
  const filePath = NodePath.join(TRANSLATIONS_DIR, file);
  const generatedLocale = readJson(filePath);
  const nextLocale = {};

  for (const key of finalKeyOrder) {
    if (locale !== "en" && Object.hasOwn(overrides, key)) {
      const entry = overrides[key];
      if (entry && Object.hasOwn(entry, locale)) {
        nextLocale[key] = entry[locale];
        appliedOverrides += 1;
        continue;
      }
    }
    nextLocale[key] = generatedLocale[key];
  }

  NodeFS.writeFileSync(filePath, `${JSON.stringify(nextLocale, null, 2)}\n`);
}

const vpBin = NodePath.join(
  ROOT,
  "node_modules/.bin",
  // oxlint-disable-next-line t3code/no-global-process-runtime -- Standalone maintenance script run outside Effect.
  process.platform === "win32" ? "vp.cmd" : "vp",
);
runOrThrow(vpBin, ["fmt", TRANSLATIONS_DIR], ROOT);

const missingOverrides = tailKeys.filter((key) => !overrideKeys.has(key));
const unusedOverrides = Object.keys(overrides)
  .filter((key) => !generatedKeySet.has(key))
  .toSorted();

console.log(
  `Applied custom i18n overrides (${appliedOverrides} locale entries across ${files.length - 1} locales, ${tailKeys.length} tail keys).`,
);
if (missingOverrides.length > 0) {
  console.warn(
    `Warning: ${missingOverrides.length} newly extracted key(s) have no entry in custom/i18n-overrides.json:`,
  );
  for (const key of missingOverrides) {
    console.warn(`  ${key}: ${JSON.stringify(generatedEn[key])}`);
  }
}
if (unusedOverrides.length > 0) {
  console.warn(
    `Note: ${unusedOverrides.length} key(s) in custom/i18n-overrides.json are no longer referenced by source.`,
  );
}
