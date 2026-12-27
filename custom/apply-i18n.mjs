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

function validTranslation(source, translation) {
  if (typeof source === "string") {
    return typeof translation === "string" && translation.trim().length > 0;
  }
  if (!Array.isArray(source) || !Array.isArray(translation) || translation.length === 0)
    return false;
  const remaining = source.filter(Array.isArray);
  for (const part of translation) {
    if (typeof part === "string") continue;
    if (!Array.isArray(part) || (part.length !== 1 && part.length !== 3)) return false;
    const index = remaining.findIndex(
      (token) => token.length === part.length && token[0] === part[0] && token[1] === part[1],
    );
    if (index < 0) return false;
    const [token] = remaining.splice(index, 1);
    if (part.length === 1) continue;
    const choices = part[2];
    if (
      choices === null ||
      typeof choices !== "object" ||
      Array.isArray(choices) ||
      !Object.hasOwn(choices, "other")
    )
      return false;
    if (
      part[1] === "select" &&
      Object.keys(token[2]).some((name) => !Object.hasOwn(choices, name))
    ) {
      return false;
    }
    for (const [key, branch] of Object.entries(choices)) {
      // A locale may use different plural categories from English.
      if (part[1] !== "select" && !/^(zero|one|two|few|many|other|=\d+)$/.test(key)) return false;
      if (!validTranslation(token[2][key] ?? token[2].other, branch)) return false;
    }
  }
  return (
    remaining.length === 0 &&
    translation.some((part) => typeof part !== "string" || part.trim().length > 0)
  );
}

function catalogNames() {
  return NodeFS.readdirSync(TRANSLATIONS_DIR)
    .filter((name) => name.endsWith(".json"))
    .toSorted();
}

function applyTranslations() {
  runOrThrow(process.execPath, ["node_modules/gt/bin/main.js", "generate"], WEB_DIR);

  const generatedEn = readJson(enPath);
  const baseOrder = Object.keys(upstreamEn).filter((key) => Object.hasOwn(generatedEn, key));
  const tailKeys = Object.keys(generatedEn)
    .filter((key) => !Object.hasOwn(upstreamEn, key))
    .toSorted();
  const finalKeyOrder = [...baseOrder, ...tailKeys];
  const files = catalogNames();

  const problems = [];
  const applicable = new Set();
  for (const key of Object.keys(upstreamEn)) {
    if (!Object.hasOwn(generatedEn, key)) problems.push(`Missing upstream key: ${key}`);
  }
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
      const valid = translated !== undefined && validTranslation(generatedEn[key], translated);
      if (translated !== undefined && !valid)
        problems.push(`Invalid ${locale} translation or placeholders: ${key}`);
      const value = valid ? translated : (upstream[key] ?? generatedLocale[key]);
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

  runOrThrow(process.execPath, ["node_modules/vite-plus/bin/vp", "fmt", TRANSLATIONS_DIR], ROOT);
  console.log(`Applied ${applicable.size} custom translations across ${files.length - 1} locales.`);
}

// GT writes its catalogs in place before validation. Keep their original bytes until formatting succeeds.
const originals = new Map(
  catalogNames().map((name) => [name, NodeFS.readFileSync(NodePath.join(TRANSLATIONS_DIR, name))]),
);
try {
  applyTranslations();
} catch (cause) {
  for (const name of catalogNames()) {
    if (!originals.has(name)) NodeFS.unlinkSync(NodePath.join(TRANSLATIONS_DIR, name));
  }
  for (const [name, bytes] of originals) {
    NodeFS.writeFileSync(NodePath.join(TRANSLATIONS_DIR, name), bytes);
  }
  throw cause;
}
