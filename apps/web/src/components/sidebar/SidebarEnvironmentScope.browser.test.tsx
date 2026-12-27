import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { type EnvironmentMachineKind } from "@t3tools/contracts/environment";
import { applySidebarEnvironmentFilter } from "./customSidebarEnvironmentFilter";
import { describe, expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { useUiStateStore } from "~/uiStateStore";
import { render } from "../../../test/render";
import { SidebarProvider } from "../ui/sidebar";
import { SidebarEnvironmentScope } from "./SidebarEnvironmentScope";

function Harness({
  environments,
}: {
  readonly environments: readonly {
    readonly environmentId: EnvironmentId;
    readonly label: string;
  }[];
}) {
  const excluded = new Set(useUiStateStore((s) => s.sidebarExcludedEnvironmentIds));
  const machines = new Map<EnvironmentId, EnvironmentMachineKind>(
    environments.map(({ environmentId }) => [environmentId, "desktop"]),
  );
  return (
    <SidebarProvider>
      <SidebarEnvironmentScope
        key={[...excluded].join(",")}
        environments={environments}
        machineByEnvironmentId={machines}
        excludedEnvironmentIds={excluded}
        onChangeExcluded={(next) => {
          applySidebarEnvironmentFilter(next, (keys) =>
            keys.filter(
              (key) => !next.has(EnvironmentId.make(key === "project-a" ? "local" : "remote")),
            ),
          );
        }}
      />
      <output data-testid="excluded">{[...excluded].toSorted().join(",")}</output>
    </SidebarProvider>
  );
}

describe("SidebarEnvironmentScope", () => {
  it("hides the selector when only one environment exists", async () => {
    await using screen = await render(
      <Harness
        environments={[{ environmentId: EnvironmentId.make("local"), label: "This Mac" }]}
      />,
      { router: false },
    );
    await expect
      .element(screen.getByRole("button", { name: "Environment", exact: true }))
      .not.toBeInTheDocument();
  });

  it("filters to one environment and resets back to all environments", async () => {
    const local = EnvironmentId.make("local");
    const remote = EnvironmentId.make("remote");
    await using screen = await render(
      <Harness
        environments={[
          { environmentId: local, label: "This Mac" },
          { environmentId: remote, label: "Build machine" },
        ]}
      />,
      { router: false },
    );

    const store = useUiStateStore.getState();
    store.setSidebarProjectScopeKeys(["project-a"]);
    const selector = screen.getByRole("button", { name: "Environment", exact: true });
    await expect.element(selector).toHaveAttribute("data-active", "false");
    await expect.element(screen.getByTestId("excluded")).toHaveTextContent("");

    await userEvent.click(selector);
    await expect
      .element(page.getByRole("menuitemradio", { name: "All environments" }))
      .toBeChecked();
    await userEvent.click(page.getByRole("menuitemradio", { name: "Build machine" }));

    const activeSelector = screen.getByRole("button", { name: "Environment: Build machine" });
    await expect.element(activeSelector).toHaveAttribute("data-active", "true");
    await expect.element(screen.getByTestId("excluded")).toHaveTextContent("local");

    expect(useUiStateStore.getState().sidebarProjectScopeKeys).toEqual([]);
    await userEvent.click(activeSelector);
    await userEvent.click(page.getByRole("menuitemradio", { name: "All environments" }));
    await expect.element(selector).toHaveAttribute("data-active", "false");
    await expect.element(screen.getByTestId("excluded")).toHaveTextContent("");
    expect(useUiStateStore.getState().sidebarProjectScopeKeys).toEqual(["project-a"]);

    await userEvent.click(selector);
    await userEvent.click(page.getByRole("menuitemradio", { name: "Build machine" }));
    store.setSidebarProjectScopeKeys(["project-b"]);
    await userEvent.click(activeSelector);
    await userEvent.click(page.getByRole("menuitemradio", { name: "All environments" }));
    expect(useUiStateStore.getState().sidebarProjectScopeKeys).toEqual(["project-b"]);
    await userEvent.click(selector);
    await userEvent.click(page.getByRole("menuitemradio", { name: "Build machine" }));
    await userEvent.click(activeSelector);
    await userEvent.click(page.getByRole("menuitemradio", { name: "This Mac" }));
    expect(useUiStateStore.getState().sidebarProjectScopeKeys).toEqual([]);
    applySidebarEnvironmentFilter(new Set());
    expect(useUiStateStore.getState().sidebarProjectScopeKeys).toEqual(["project-b"]);
    store.setSidebarProjectScopeKeys(store.sidebarProjectScopeKeys);
  });
});
