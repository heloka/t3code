import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { it, expect } from "vite-plus/test";
import { render } from "../../../test/render";
import { getRenderablePatch } from "~/lib/diffRendering";
import {
  CustomDiffReviewProgress,
  diffFileReviewFingerprint,
  useCustomDiffFileActions,
  DiffFileHeaderMetadata,
} from "./CustomDiffFileActions";
import { useCustomDiffReviewStore } from "./customDiffReviewStore";
import { getDiffHeaderClickAction } from "./diffHeaderClick";
import { userEvent } from "vite-plus/test/browser";

function parseFile(line: string) {
  const parsed = getRenderablePatch(
    [
      "diff --git a/a.ts b/a.ts",
      "--- a/a.ts",
      "+++ b/a.ts",
      "@@ -1 +1 @@",
      "-old",
      `+${line}`,
      "",
    ].join("\n"),
  );
  if (parsed?.kind !== "files") throw new Error("invalid fixture");
  return parsed.files[0]!;
}

it("keeps server identities when patches load and rejects unverified empty diffs", () => {
  const file = parseFile("new");
  const placeholder = { ...file, hunks: [] };
  expect(diffFileReviewFingerprint(file, "blob")).toBe(
    diffFileReviewFingerprint(placeholder, "blob"),
  );
  expect(diffFileReviewFingerprint(file, "other")).not.toBe(
    diffFileReviewFingerprint(file, "blob"),
  );
  expect(diffFileReviewFingerprint(placeholder)).toBeNull();
  expect(diffFileReviewFingerprint(file)).not.toBe(
    diffFileReviewFingerprint(parseFile("different")),
  );
  const ids = { newObjectId: "abcdef1", prevObjectId: "1234567" };
  expect(diffFileReviewFingerprint({ ...file, ...ids })).toBe(
    diffFileReviewFingerprint({ ...placeholder, ...ids }),
  );
});

it("evicts the oldest review scopes and releases empty ones", () => {
  const initial = useCustomDiffReviewStore.getState();
  using _restore = { [Symbol.dispose]: () => useCustomDiffReviewStore.setState(initial) };
  const read = () => useCustomDiffReviewStore.getState().reviewedFingerprintsByScopeKey;
  for (let i = 0; i < 100; i++) initial.setFileReviewed(`scope-${i}`, "a", "v1");
  initial.setFileReviewed("scope-0", "a", "v2");
  initial.setFileReviewed("scope-100", "a", "v1");
  expect(Object.keys(read())).toHaveLength(100);
  expect(read()["scope-1"]).toBeUndefined();
  initial.setFileReviewed("scope-0", "a", null);
  expect(read()["scope-0"]).toBeUndefined();
});

it("marks one occurrence of a repeated path without counting its sibling", async () => {
  const initial = useCustomDiffReviewStore.getState();
  using _restore = { [Symbol.dispose]: () => useCustomDiffReviewStore.setState(initial) };
  const entries = ["first", "second"].map((fileKey) => ({ fileKey, reviewFingerprint: "hash" }));
  await using screen = await render(
    <>
      {entries.map(({ fileKey, reviewFingerprint }) => (
        <DiffFileHeaderMetadata
          key={fileKey}
          filePath="a.ts"
          previousPath={undefined}
          fileKey={fileKey}
          fingerprint={reviewFingerprint}
          stat={null}
          actions={{
            reviewScopeKey: "scope",
            discardScopeKey: "discard",
            canDiscard: false,
            onDiscardFile: () => {},
            onToggleReviewed: (key, fp, reviewed) =>
              initial.setFileReviewed("scope", key, reviewed ? fp : null),
          }}
        />
      ))}
      <CustomDiffReviewProgress reviewScopeKey="scope" shownFileEntries={entries} />
    </>,
    { router: false },
  );
  const toggles = screen.getByRole("checkbox");
  (toggles.nth(0).element() as HTMLElement).focus();
  await userEvent.keyboard(" ");
  await expect.element(toggles.nth(1)).not.toBeChecked();
  await expect
    .element(screen.getByTestId("diff-reviewed-progress"))
    .toHaveTextContent("1/2 viewed");
});

function Entry({
  env,
  cwd,
  base,
  label,
}: {
  env: string;
  cwd: string;
  base: string;
  label: string;
}) {
  const actions = useCustomDiffFileActions({
    collapseScopeKey: "shared",
    environmentId: EnvironmentId.make(env),
    gitCwd: cwd,
    baseRef: base,
    isUnstagedSelection: true,
    setDiffFileCollapsed: () => {},
    refreshDiffFromUserAction: () => {},
  });
  return (
    <div
      data-testid={label}
      data-review={actions.reviewScopeKey}
      data-scope={actions.discardScopeKey}
    >
      <DiffFileHeaderMetadata
        filePath="a.ts"
        previousPath={undefined}
        fileKey="a"
        fingerprint="fp"
        stat={null}
        actions={{ ...actions, canDiscard: true }}
      />
    </div>
  );
}
it("isolates in-flight discard state by repo, environment and path, and review state by base ref too", async () => {
  await using screen = await render(
    <>
      <Entry env="env" cwd="/a" base="main" label="A" />
      <Entry env="env" cwd="/b" base="main" label="B" />
      <Entry env="env" cwd="/a" base="topic" label="C" />
      <Entry env="other" cwd="/a" base="main" label="D" />
    </>,
    { router: false },
  );
  const row = (id: string) => screen.getByTestId(id);
  const button = (id: string) => row(id).getByRole("button", { name: "Discard changes in a.ts" });
  const key = (id: string) => row(id).element().getAttribute("data-scope") + ":a.ts";
  const store = useCustomDiffReviewStore.getState();
  expect(
    new Set(["A", "B", "C", "D"].map((id) => row(id).element().getAttribute("data-review"))).size,
  ).toBe(4);
  store.setDiscarding(key("A"), true);
  await expect.element(button("A")).toBeDisabled();
  await expect.element(button("C")).toBeDisabled();
  await expect.element(button("B")).toBeEnabled();
  await expect.element(button("D")).toBeEnabled();
  store.setDiscarding(key("B"), true);
  store.setDiscarding(key("A"), false);
  await expect.element(button("A")).toBeEnabled();
  await expect.element(button("B")).toBeDisabled();
  store.setDiscarding(key("B"), false);
});

it("does not handle review controls or links as pop-out header clicks", () => {
  const f = document.createElement("iframe");
  document.body.append(f);
  using _f = { [Symbol.dispose]: () => f.remove() };
  const doc = f.contentDocument!;
  doc.body.innerHTML =
    "<div data-diffs-header><label data-viewed-toggle><span>Viewed</span></label><a>link</a><button>button</button></div>";
  const actions: unknown[] = [];
  doc.addEventListener("click", (e) => actions.push(getDiffHeaderClickAction(e)));
  doc.querySelectorAll<HTMLElement>("span,a,button").forEach((el) => el.click());
  expect(actions).toEqual([null, null, null]);
});
