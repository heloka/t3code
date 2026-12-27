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
  await screen.getByText("first", { exact: true }).hover();
  await expect.poll(() => getComputedStyle(control).opacity).toBe("1");
  await copy.click();
  expect(writeText).toHaveBeenCalledExactlyOnceWith(command);
});
