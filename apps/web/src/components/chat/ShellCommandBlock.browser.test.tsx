import { expect, it, vi } from "vite-plus/test";

import "~/index.css";
import { render } from "../../../test/render";
import { ShellCommandBlock } from "./ShellCommandBlock";

it("reveals the copy control on hover and copies the original command", async () => {
  const command = "  echo first\nprintf '\tsecond'";
  await using screen = await render(<ShellCommandBlock command={command} />);
  using writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
  const copy = screen.getByRole("button", { name: "Copy command" });

  await expect.element(copy).toBeInTheDocument();
  const control = copy.element().parentElement!;
  expect(getComputedStyle(control).opacity).toBe("0");
  await expect.element(screen.getByText("first", { exact: true })).toBeVisible();
  // Syntax highlighting replaces the command's text nodes while the pointer moves.
  await screen.getByText("$", { exact: true }).hover();
  await expect.element(control).toHaveStyle({ opacity: "1" });
  await copy.click();
  expect(writeText).toHaveBeenCalledExactlyOnceWith(command);
});
