#!/usr/bin/env node
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import * as NodeUtil from "node:util";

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

function git(...args) {
  return NodeChildProcess.execFileSync("git", args, {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });
}

const { values } = NodeUtil.parseArgs({
  options: { base: { type: "string" }, strict: { type: "boolean" } },
});
const ref = values.base ?? git("merge-base", "HEAD", "upstream/main").trim();
const base = git("rev-parse", "--verify", "--end-of-options", `${ref}^{commit}`).trim();
const readUpstream = (file) =>
  JSON.parse(git("show", `${base}:apps/web/src/i18n/translations/${file}`));
const upstreamEn = readUpstream("en.json");
const allowedUpstreamOverrides = new Set();
const overrides = readJson(OVERRIDES_PATH);
const enPath = NodePath.join(TRANSLATIONS_DIR, "en.json");

runOrThrow(process.execPath, ["node_modules/gt/bin/main.js", "generate"], WEB_DIR);

const generatedEn = readJson(enPath);
const baseOrder = Object.keys(upstreamEn).filter((key) => Object.hasOwn(generatedEn, key));
const tailKeys = Object.keys(generatedEn)
  .filter((key) => !Object.hasOwn(upstreamEn, key))
  .toSorted();
const finalKeyOrder = [...baseOrder, ...tailKeys];
const files = NodeFS.readdirSync(TRANSLATIONS_DIR)
  .filter((name) => name.endsWith(".json"))
  .toSorted();

const problems = [];
const applicable = new Set();
for (const key of tailKeys) {
  if (!Object.hasOwn(overrides, key))
    problems.push(`Missing override for ${key}: ${JSON.stringify(generatedEn[key])}`);
}
for (const [key, entry] of Object.entries(overrides)) {
  if (!Object.hasOwn(generatedEn, key)) {
    problems.push(`Unused override: ${key}`);
  } else if (Object.hasOwn(upstreamEn, key) && !allowedUpstreamOverrides.has(key)) {
    problems.push(`Override conflicts with upstream: ${key}`);
  } else if (!NodeUtil.isDeepStrictEqual(entry?.en, generatedEn[key])) {
    problems.push(`Stale English text: ${key}`);
  } else {
    applicable.add(key);
  }
}

const catalogs = new Map();
for (const file of files) {
  const locale = file.slice(0, -".json".length);
  const filePath = NodePath.join(TRANSLATIONS_DIR, file);
  const generatedLocale = readJson(filePath);
  const upstream = locale === "en" ? upstreamEn : readUpstream(file);
  const nextLocale = {};
  for (const key of finalKeyOrder) {
    const translated = applicable.has(key) ? overrides[key][locale] : undefined;
    if (applicable.has(key) && translated === undefined) {
      problems.push(`Missing ${locale} override: ${key}`);
    }
    const value = translated ?? upstream[key] ?? generatedLocale[key];
    if (value === undefined) problems.push(`Missing ${locale} translation: ${key}`);
    nextLocale[key] = value ?? generatedEn[key];
  }
  catalogs.set(filePath, nextLocale);
}
for (const problem of problems) console.warn(problem);
if (values.strict && problems.length > 0) {
  throw new Error(`Found ${problems.length} custom translation problem(s).`);
}
for (const [filePath, catalog] of catalogs) {
  NodeFS.writeFileSync(filePath, `${JSON.stringify(catalog, null, 2)}\n`);
}

const vpBin = NodePath.join(
  ROOT,
  "node_modules/.bin",
  // oxlint-disable-next-line t3code/no-global-process-runtime -- Standalone maintenance script run outside Effect.
  process.platform === "win32" ? "vp.cmd" : "vp",
);
runOrThrow(vpBin, ["fmt", TRANSLATIONS_DIR], ROOT);

console.log(`Applied ${applicable.size} custom translations across ${files.length - 1} locales.`);
