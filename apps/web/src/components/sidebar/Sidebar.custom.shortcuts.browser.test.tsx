import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId, type ScopedThreadRef } from "@t3tools/contracts";
import { compileResolvedKeybindingsConfig } from "@t3tools/shared/keybindings";
import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { makeThreadFixture } from "../../test-fixtures";
import { resetRecentThreadHistory } from "./recentThreadHistory";
import { useCustomSidebarShortcuts } from "./useCustomSidebarShortcuts";

const envId = EnvironmentId.make("local");
const threads = [
  makeThreadFixture({ environmentId: envId, id: ThreadId.make("thread-a"), title: "Thread A" }),
  makeThreadFixture({ environmentId: envId, id: ThreadId.make("thread-b"), title: "Thread B" }),
  makeThreadFixture({ environmentId: envId, id: ThreadId.make("thread-c"), title: "Thread C" }),
];
const keybindings = compileResolvedKeybindingsConfig([
  { key: "alt+w", command: "thread.switchPrevious", when: "!terminalFocus && !previewFocus" },
]);

function ShortcutHarness() {
  const [active, setActive] = useState<ScopedThreadRef>(() =>
    scopeThreadRef(envId, ThreadId.make("thread-a")),
  );
  const routeKey = scopedThreadKey(active);
  useCustomSidebarShortcuts({
    routeRowKey: routeKey,
    routeRowThreadKey: routeKey,
    routeTarget: { kind: "server", threadRef: active },
    routeThreadRef: active,
    threads,
    operableEnvironments: new Set([envId]),
    keybindings,
    navigateToDraft: () => {},
    navigateToThread: (ref) => setActive(ref),
    onNeedsYouThreadActivate: (ref) => setActive(ref),
  });
  return (
    <div>
      <output data-testid="active-thread">{active.threadId}</output>
      <button
        type="button"
        onClick={() => setActive(scopeThreadRef(envId, ThreadId.make("thread-c")))}
      >
        Go C
      </button>
    </div>
  );
}

it("toggles back and forth between the two most recently visited threads with Alt+W", async () => {
  resetRecentThreadHistory();
  using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
  await using screen = await render(<ShortcutHarness />, { router: false });

  await expect.element(screen.getByTestId("active-thread")).toHaveTextContent("thread-a");
  await userEvent.click(screen.getByRole("button", { name: "Go C" }));
  await expect.element(screen.getByTestId("active-thread")).toHaveTextContent("thread-c");

  await userEvent.keyboard("{Alt>}w{/Alt}");
  await expect.element(screen.getByTestId("active-thread")).toHaveTextContent("thread-a");

  await userEvent.keyboard("{Alt>}w{/Alt}");
  await expect.element(screen.getByTestId("active-thread")).toHaveTextContent("thread-c");

  const input = document.createElement("input");
  input.setAttribute("data-terminal-owner", "drawer");
  document.body.append(input);
  using _input = { [Symbol.dispose]: () => input.remove() };
  input.focus();
  await userEvent.keyboard("{Alt>}w{/Alt}");
  await expect.element(screen.getByTestId("active-thread")).toHaveTextContent("thread-c");
});
