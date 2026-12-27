import { ProviderTurnId } from "@t3tools/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";
import type { ComponentProps } from "react";
import { expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { render } from "../../../test/render";
import { ComposerContextMeter } from "./ComposerContextMeter";
import { ComposerSessionStatsBar } from "./ComposerSessionStatsBar";
import { ComposerSurface } from "./ComposerSurface";

type Props = ComponentProps<typeof ComposerSessionStatsBar>;

const first = ProviderTurnId.make("first");
const second = ProviderTurnId.make("second");
const usage = {
  usageScope: "main_agent",
  usageStatus: "complete",
  hasSubagents: false,
  inputTokens: 100,
  cachedInputTokens: 50,
  outputTokens: 20,
} as const;
const providerTurns: Props["providerTurns"] = [
  {
    id: first,
    status: "completed",
    startedAt: DateTime.makeUnsafe(0),
    completedAt: DateTime.makeUnsafe(2_000),
    firstTokenLatencyMs: 200,
    decodeDurationMs: 750,
    turnTokenUsage: usage,
  },
  {
    id: second,
    status: "completed",
    startedAt: DateTime.makeUnsafe(2_000),
    completedAt: DateTime.makeUnsafe(4_000),
    firstTokenLatencyMs: 400,
    decodeDurationMs: 840,
    turnTokenUsage: usage,
  },
];
const turnItems: Props["turnItems"] = [
  {
    type: "command_execution",
    providerTurnId: first,
    startedAt: DateTime.makeUnsafe(0),
    completedAt: DateTime.makeUnsafe(800),
  },
];

it("keeps empty draft icons only in the centered footer and respects disabled stats", async () => {
  await using screen = await render(<ComposerSessionStatsBar providerTurns={[]} turnItems={[]} />);
  expect(screen.container.querySelector('[data-slot="composer-stats-strip"]')).toBeNull();

  await screen.rerender(<ComposerSessionStatsBar centered providerTurns={[]} turnItems={[]} />);
  for (const name of ["Session overview", "Tokens & cache"]) {
    const button = screen.getByRole("button", { name });
    await expect.element(button).toBeVisible();
    expect(button.element().querySelector("svg")).not.toBeNull();
    expect(button.element().textContent).toBe("");
  }

  await screen.rerender(
    <ComposerSessionStatsBar centered providerTurns={providerTurns} turnItems={turnItems} />,
  );
  await expect.element(screen.getByRole("button", { name: "25 tok/s" })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Cache hit 50%" })).toBeVisible();

  await screen.rerender(
    <ComposerSessionStatsBar
      centered
      enabled={false}
      providerTurns={providerTurns}
      turnItems={turnItems}
    />,
  );
  expect(screen.container.querySelector('[data-slot="composer-stats-strip"]')).toBeNull();
});

it("opens both floating cards independently inside the composer context strip", async () => {
  await using screen = await render(
    <ComposerSurface.Shell contextRow>
      <ComposerSurface.ContextStrip>
        <ComposerSessionStatsBar providerTurns={providerTurns} turnItems={turnItems} />
      </ComposerSurface.ContextStrip>
    </ComposerSurface.Shell>,
  );
  const strip = screen.container.querySelector('[data-slot="composer-stats-strip"]');
  expect(strip?.parentElement).toHaveAttribute("data-slot", "composer-context-strip");

  await screen.getByRole("button", { name: "25 tok/s" }).hover();
  const overview = page.getByRole("dialog", { name: "Session overview" });
  await expect.element(overview).toHaveAttribute("data-chat-composer-floating-layer", "true");
  await expect.element(overview.getByText("Latest turn")).not.toBeInTheDocument();
  await expect
    .element(overview.getByRole("row", { name: /First response .TTFT. 300 ms$/ }))
    .toBeVisible();
  await expect
    .element(overview.getByRole("row", { name: /Time outside tools 3.2 s$/ }))
    .toBeVisible();
  await expect.element(overview.getByRole("row", { name: /Tool execution 0.8 s$/ })).toBeVisible();
  await expect
    .element(overview.getByRole("row", { name: /Cache hit rate/ }))
    .not.toBeInTheDocument();
  await userEvent.keyboard("{Escape}");
  await expect.element(overview).not.toBeInTheDocument();

  await screen.getByRole("button", { name: "240 · Cache 50%" }).click();
  const tokens = page.getByRole("dialog", { name: "Tokens & cache" });
  await expect.element(tokens.getByText("Hit 50%")).toBeVisible();
  await expect.element(tokens.getByText("Latest turn")).not.toBeInTheDocument();
  await expect.element(tokens.getByRole("row", { name: /Total tokens 240$/ })).toBeVisible();
  await expect.element(tokens.getByRole("row", { name: /Cache read 100$/ })).toBeVisible();
  await expect.element(tokens.getByRole("row", { name: /Uncached input 100$/ })).toBeVisible();
});

it("shows only measured token and rate fields for partial provider usage", async () => {
  await using screen = await render(
    <ComposerSessionStatsBar
      providerTurns={[
        {
          ...providerTurns[0]!,
          turnTokenUsage: {
            usageScope: "main_agent",
            usageStatus: "partial",
            hasSubagents: false,
            inputTokens: 42_812,
          },
        },
      ]}
      turnItems={[]}
    />,
  );

  await expect.element(screen.getByRole("button", { name: /tok\/s/ })).not.toBeInTheDocument();
  await screen.getByRole("button", { name: "42.8K" }).click();
  const tokens = page.getByRole("dialog", { name: "Tokens & cache" });
  await expect.element(tokens.getByRole("row", { name: /Input tokens 42,812/ })).toBeVisible();
  await expect.element(tokens.getByText("Output tokens")).not.toBeInTheDocument();
  await expect.element(tokens.getByText("Cache read")).not.toBeInTheDocument();
});

it("keeps token and cache stats accessible as the centered footer narrows", async () => {
  const container = document.createElement("div");
  container.style.width = "42rem";
  await using screen = await render(
    <ComposerSurface.Shell>
      <ComposerSessionStatsBar centered providerTurns={providerTurns} turnItems={turnItems} />
    </ComposerSurface.Shell>,
    { container },
  );

  const speed = screen.getByRole("button", { name: "25 tok/s" });
  await expect.element(speed).toBeVisible();
  const cache = screen.getByRole("button", { name: "Cache hit 50%" });
  await expect.element(cache).toBeVisible();
  await expect.element(cache.getByText("50%")).toBeVisible();
  await cache.click();
  const tokens = page.getByRole("dialog", { name: "Tokens & cache" });
  await expect.element(tokens.getByText("240 tok", { exact: true })).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(tokens).not.toBeInTheDocument();

  container.style.width = "30rem";
  await expect.element(cache).toBeVisible();
  await expect.element(cache.getByText("50%")).not.toBeVisible();
  await speed.click();
  const overview = page.getByRole("dialog", { name: "Session overview" });
  await expect
    .element(overview.getByRole("row", { name: /Streaming output rate 25 tok\/s/ }))
    .toBeVisible();
  await expect
    .element(overview.getByRole("row", { name: /First response .TTFT. 300 ms/ }))
    .toBeVisible();
  await expect.element(overview.getByText("Latest turn")).not.toBeInTheDocument();
  await expect.element(overview.getByRole("row", { name: /Total tokens/ })).not.toBeInTheDocument();
  await expect
    .element(overview.getByRole("row", { name: /Cache hit rate/ }))
    .not.toBeInTheDocument();
  await userEvent.keyboard("{Escape}");
  await expect.element(overview).not.toBeInTheDocument();

  await cache.click();
  await expect.element(tokens.getByRole("row", { name: "Cache hit rate 50%" })).toBeVisible();
  await expect.element(tokens.getByText("Latest turn")).not.toBeInTheDocument();
  await userEvent.keyboard("{Escape}");
  await expect.element(tokens).not.toBeInTheDocument();

  await screen.rerender(
    <ComposerSurface.Shell>
      <ComposerSessionStatsBar
        centered
        providerTurns={[
          {
            id: first,
            status: "completed",
            startedAt: DateTime.makeUnsafe(0),
            completedAt: DateTime.makeUnsafe(2_000),
            firstTokenLatencyMs: 200,
            turnTokenUsage: { ...usage, outputTokens: 21 },
          },
        ]}
        turnItems={[]}
      />
    </ComposerSurface.Shell>,
  );
  const estimated = screen.getByRole("button", { name: "12 tok/s", exact: true });
  await expect.element(estimated).toHaveTextContent("12 tok/s");
  await estimated.click();
  await expect
    .element(overview.getByRole("row", { name: "Streaming output rate 12 tok/s" }))
    .toBeVisible();
  await expect
    .element(overview.getByRole("row", { name: "Effective output rate 11 tok/s" }))
    .toBeVisible();
  await overview.getByText("Streaming output rate").hover();
  await expect.element(page.getByText(/Estimated from turn timelines/).first()).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await userEvent.keyboard("{Escape}");
  await expect.element(overview).not.toBeInTheDocument();
  await cache.click();
  await expect.element(tokens.getByText("121 tok", { exact: true })).toBeVisible();
});

it("keeps context counts accessible when only the percentage is shown", async () => {
  await using screen = await render(<ComposerContextMeter usage={null} showPercentage />);
  const empty = screen.getByRole("button", { name: "Context window" });
  expect(empty.element().querySelectorAll("circle")).toHaveLength(1);
  expect(empty.element().textContent).toBe("");
  await screen.rerender(
    <ComposerContextMeter
      usage={{ usedTokens: 67_000, maxTokens: 100_000, usedPercentage: 67 }}
      showPercentage
    />,
  );
  const context = screen.getByRole("button", { name: "Context: 67k / 100k (67%)" });
  await expect.element(context).toHaveTextContent("67%");
  await context.click();
  const popover = page.getByRole("dialog", { name: "Context window" });
  await expect.element(popover.getByText("67k / 100k", { exact: true })).toBeVisible();
  await expect.element(popover.getByText("67,000", { exact: true })).toBeVisible();
  await expect.element(popover.getByText("33,000", { exact: true })).toBeVisible();
});
