import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { act, fakeTimers, render } from "../../../test/render";
import { ComposerContextMeter } from "./ComposerContextMeter";

it("opens context usage on activation and closes on toggle, Escape, or outside click", async () => {
  const label = "Context: 120k / 200k (60%)";
  await using screen = await render(
    <>
      <button type="button">Outside</button>
      <ComposerContextMeter
        usage={{ usedTokens: 120_000, maxTokens: 200_000, usedPercentage: 60 }}
      />
    </>,
    { router: false }, // no routes involved
  );
  const popup = page.getByRole("dialog", { name: "Context window" });
  {
    using _timers = fakeTimers();
    await userEvent.hover(screen.getByLabelText(label));
    await act(() => vi.runOnlyPendingTimers());
    expect(page.getByRole("tooltip").query()).toBeNull();
    expect(popup.query()).toBeNull();
  }

  const meter = screen.getByRole("button", { name: label });
  await userEvent.click(meter);
  await expect.element(popup).toHaveTextContent(label);
  await userEvent.click(meter);
  await expect.element(popup).not.toBeInTheDocument();

  await expect.element(meter).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  await expect.element(popup).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(popup).not.toBeInTheDocument();
  await expect.element(meter).toHaveFocus();

  await userEvent.click(meter);
  await expect.element(popup).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Outside" }));
  await expect.element(popup).not.toBeInTheDocument();
});
