import { EnvironmentId, SETTINGS_SECRET_REDACTED } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";

const actions = vi.hoisted(() => ({ test: vi.fn(), save: vi.fn(), close: vi.fn() }));

vi.mock(import("../../state/cprUsage"), () => ({
  cprUsage: { test: { permissionAtom: () => writable } } as never,
  cprHubsAtom: null as never,
  useCprUsage: null as never,
}));
vi.mock(import("../../state/environments"), async (original) => ({
  ...(await original()),
  useEnvironments: (() => ({ environments })) as never,
}));
vi.mock(import("../../state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentsWithScope: () => new Set([localId, remoteId]),
}));
vi.mock(import("../../state/use-atom-command"), () => ({
  useAtomCommand: (() => actions.test) as never,
}));
vi.mock(import("../../hooks/useSettings"), async (original) => ({
  ...(await original()),
  useEnvironmentSettings: (() => ({})) as never,
  useUpdateEnvironmentSettings: ((environmentId: EnvironmentId) =>
    (patch: unknown, options?: { onSaved?: () => void }) => {
      actions.save(environmentId, patch);
      options?.onSaved?.();
    }) as never,
}));
vi.mock(import("./SecretSourceInput"), async (original) => ({
  ...(await original()),
  useSecretSources: () => [],
}));

import { AddUsageLimitSourceDialog } from "./AddUsageLimitSourceDialog";

const writable = Atom.make(true);
const localId = EnvironmentId.make("local");
const remoteId = EnvironmentId.make("remote");
const environments = [
  {
    environmentId: localId,
    label: "Local host",
    connection: { phase: "connected" },
    serverConfig: {},
  },
  {
    environmentId: remoteId,
    label: "Remote host",
    connection: { phase: "connected" },
    serverConfig: {},
  },
];

it("selects CPR and the target environment, tests the key there, then saves the hub", async () => {
  actions.test.mockReset().mockResolvedValue(AsyncResult.success(undefined));
  actions.save.mockReset();
  actions.close.mockReset();
  await using _screen = await render(
    <AddUsageLimitSourceDialog
      open
      environmentId={localId}
      environmentLabel="Local host"
      onOpenChange={actions.close}
    />,
  );

  await page.getByRole("combobox", { name: "Hub type" }).click();
  await page.getByRole("option", { name: "CPR", exact: true }).click();
  await page.getByRole("combobox", { name: "Environment" }).click();
  await page.getByRole("option", { name: "Remote host", exact: true }).click();
  await page.getByRole("textbox", { name: "Hub URL" }).fill("https://CPR.example:443/proxy/");
  await page.getByRole("textbox", { name: "Admin API key" }).fill("fake-admin-key");
  await page.getByRole("button", { name: "Test connection" }).click();
  await expect.element(page.getByRole("status")).toHaveTextContent("Connection verified.");
  expect(actions.test).toHaveBeenCalledWith({
    environmentId: remoteId,
    input: { kind: "draft", url: "https://cpr.example/proxy", managementKey: "fake-admin-key" },
  });
  await page.getByRole("button", { name: "Add hub" }).click();
  expect(actions.save).toHaveBeenCalledWith(remoteId, {
    usageLimitSources: {
      "cpr-cpr.example": {
        kind: "cpr",
        url: "https://cpr.example/proxy",
        managementKey: "fake-admin-key",
        enabled: true,
      },
    },
  });
  expect(actions.close).toHaveBeenCalledWith(false);
});

it("tests an unchanged saved secret by source ID and requires a new key when changing the host", async () => {
  actions.test.mockReset().mockResolvedValue(AsyncResult.success(undefined));
  await using _screen = await render(
    <AddUsageLimitSourceDialog
      open
      environmentId={localId}
      environmentLabel="Local host"
      onOpenChange={actions.close}
      editing={{
        id: "saved-cpr",
        source: {
          kind: "cpr",
          url: "https://cpr.example",
          managementKey: SETTINGS_SECRET_REDACTED,
          enabled: true,
        },
      }}
    />,
  );

  await page.getByRole("button", { name: "Test connection" }).click();
  await expect.element(page.getByRole("status")).toHaveTextContent("Connection verified.");
  expect(actions.test).toHaveBeenCalledWith({
    environmentId: localId,
    input: { kind: "saved", sourceId: "saved-cpr" },
  });
  await page.getByRole("textbox", { name: "Hub URL" }).fill("https://new-cpr.example");
  await expect.element(page.getByRole("button", { name: "Save changes" })).toBeDisabled();
  await expect
    .element(page.getByText("Enter the Admin API key again when changing the hub URL."))
    .toBeVisible();
});
