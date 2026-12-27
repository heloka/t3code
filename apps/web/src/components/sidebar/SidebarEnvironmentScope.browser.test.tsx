import { EnvironmentId, type EnvironmentMachineKind } from "@t3tools/contracts";
import { useState } from "react";
import { describe, expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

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
  const [excluded, setExcluded] = useState<ReadonlySet<EnvironmentId>>(() => new Set());
  const machines = new Map<EnvironmentId, EnvironmentMachineKind>(
    environments.map(({ environmentId }) => [environmentId, "desktop"]),
  );
  return (
    <SidebarProvider>
      <SidebarEnvironmentScope
        environments={environments}
        machineByEnvironmentId={machines}
        excludedEnvironmentIds={excluded}
        onChangeExcluded={setExcluded}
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

    await userEvent.click(activeSelector);
    await userEvent.click(page.getByRole("menuitemradio", { name: "All environments" }));
    await expect.element(selector).toHaveAttribute("data-active", "false");
    await expect.element(screen.getByTestId("excluded")).toHaveTextContent("");
  });
});
