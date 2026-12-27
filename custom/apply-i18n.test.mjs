import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { expect, it } from "vite-plus/test";

it("validates overrides against Git and rolls back GT and formatter writes on failure", ({
  onTestFinished,
}) => {
  const temp = NodeFS.mkdtempDisposableSync(NodePath.join(NodeOS.tmpdir(), "custom-i18n-"));
  onTestFinished(() => temp.remove());
  const cwd = temp.path;
  const catalogs = "apps/web/src/i18n/translations";
  const write = (file, text) => {
    const dest = NodePath.join(cwd, file);
    NodeFS.mkdirSync(NodePath.dirname(dest), { recursive: true });
    NodeFS.writeFileSync(dest, text);
  };
  const json = (file, data) => write(file, JSON.stringify(data));
  const readCatalog = (locale) =>
    NodeFS.readFileSync(NodePath.join(cwd, catalogs, locale + ".json"), "utf8");
  const git = (...args) => NodeChildProcess.execFileSync("git", args, { cwd });
  git("init", "-q", "-b", "main");
  json(catalogs + "/en.json", { official: "Hello" });
  json(catalogs + "/zh.json", { official: "官方" });
  git("add", "apps");
  git(
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.org",
    "commit",
    "--no-gpg-sign",
    "-qm",
    "catalog",
  );
  write("custom/apply-i18n.mjs", NodeFS.readFileSync(new URL("apply-i18n.mjs", import.meta.url)));
  const en = ["Welcome ", ["name"]];
  const zh = [["name"], "，欢迎"];
  const good = { custom: { en, zh } };
  write(catalogs + "/en.json", "{}\n");
  write(catalogs + "/zh.json", "{ }\n");
  write(
    "apps/web/node_modules/gt/bin/main.js",
    `
    const fs = require("node:fs");
    fs.copyFileSync("generated.json", "src/i18n/translations/en.json");
    fs.writeFileSync("src/i18n/translations/zh.json", "{}");
  `,
  );
  const run = (overrides, problem, generated = { official: "Hello", custom: en }) => {
    json("apps/web/generated.json", generated);
    json("custom/i18n-overrides.json", overrides);
    const result = NodeChildProcess.spawnSync(
      "node",
      ["custom/apply-i18n.mjs", "--base", "HEAD", "--strict"],
      { cwd, encoding: "utf8" },
    );
    if (!problem) {
      expect(result.status, result.stderr).toBe(0);
      return;
    }
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain(problem);
    expect(readCatalog("en")).toBe("{}\n");
    expect(readCatalog("zh")).toBe("{ }\n");
  };
  run(good, "Missing upstream key", { custom: en });
  run({}, "Missing override");
  run({ ...good, official: { en: "Hello", zh: "修改" } }, "conflicts with upstream");
  run({ custom: { en: "Outdated", zh } }, "Stale English");
  run({ custom: { en } }, "Missing zh override");
  for (const invalid of [
    null,
    "",
    [],
    {},
    [["other"]],
    [["name"], ["name"]],
    [["name", "plural", {}]],
  ]) {
    run({ custom: { en, zh: invalid } }, "Invalid zh");
  }
  const select = [["mode", "select", { on: ["On"], off: ["Off"], other: ["Default"] }]];
  run(
    { custom: { en: select, zh: [["mode", "select", { on: ["开"], other: ["默认"] }]] } },
    "Invalid zh",
    { official: "Hello", custom: select },
  );
  const formatter = "node_modules/vite-plus/bin/vp";
  write(formatter, 'throw new Error("format failed")');
  run(good, "format failed");
  write(formatter, "");
  run(good);
  expect(JSON.parse(readCatalog("zh"))).toEqual({ official: "官方", custom: zh });
});
