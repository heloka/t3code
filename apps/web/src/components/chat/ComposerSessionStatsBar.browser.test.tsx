import { ProviderTurnId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import type { ComponentProps } from "react";
import { expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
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
    turnTokenUsage: usage,
  },
  {
    id: second,
    status: "completed",
    startedAt: DateTime.makeUnsafe(2_000),
    completedAt: DateTime.makeUnsafe(4_000),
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

it("hides the stats for an empty draft and when disabled", async () => {
  await using screen = await render(<ComposerSessionStatsBar providerTurns={[]} turnItems={[]} />);
  expect(screen.container.querySelector('[data-slot="composer-stats-strip"]')).toBeNull();

  await screen.rerender(
    <ComposerSessionStatsBar providerTurns={providerTurns} turnItems={turnItems} />,
  );
  await expect.element(screen.getByRole("button", { name: /2 turns 1 step/ })).toBeVisible();

  await screen.rerender(
    <ComposerSessionStatsBar enabled={false} providerTurns={providerTurns} turnItems={turnItems} />,
  );
  await expect
    .element(screen.getByRole("button", { name: /2 turns 1 step/ }))
    .not.toBeInTheDocument();
});

it("opens both floating cards independently and keeps the strip above and outside the composer shell", async () => {
  await using screen = await render(
    <div>
      <ComposerSessionStatsBar providerTurns={providerTurns} turnItems={turnItems} />
      <ComposerSurface.Shell contextRow>
        <ComposerSurface.ContextStrip />
      </ComposerSurface.Shell>
    </div>,
  );
  const strip = screen.container.querySelector('[data-slot="composer-stats-strip"]');
  expect(strip?.nextElementSibling).toHaveAttribute("data-slot", "composer-shell");

  await screen.getByRole("button", { name: "2 turns 1 step · 12.5 tok/s" }).hover();
  const overview = page.getByRole("dialog", { name: "Session overview" });
  await expect.element(overview).toHaveAttribute("data-chat-composer-floating-layer", "true");
  await expect.element(overview.getByRole("columnheader", { name: "Latest turn" })).toBeVisible();
  await expect.element(overview.getByRole("row", { name: /Tool execution 20% 0%/ })).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(overview).not.toBeInTheDocument();

  await screen.getByRole("button", { name: "240 tokens · Cache 50%" }).click();
  const tokens = page.getByRole("dialog", { name: "Tokens & cache" });
  await expect.element(tokens.getByText("Hit 50%")).toBeVisible();
  await expect.element(tokens.getByRole("row", { name: /Total tokens 240 120/ })).toBeVisible();
  await expect.element(tokens.getByRole("row", { name: /Cache read 100 50/ })).toBeVisible();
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
            inputTokens: 100,
          },
        },
      ]}
      turnItems={[]}
    />,
  );

  await expect.element(screen.getByRole("button", { name: "1 turn 0 steps" })).toBeVisible();
  await screen.getByRole("button", { name: "100 tokens" }).click();
  const tokens = page.getByRole("dialog", { name: "Tokens & cache" });
  await expect.element(tokens.getByRole("row", { name: /Input tokens 100/ })).toBeVisible();
  await expect.element(tokens.getByText("Output tokens")).not.toBeInTheDocument();
  await expect.element(tokens.getByText("Cache read")).not.toBeInTheDocument();
});
