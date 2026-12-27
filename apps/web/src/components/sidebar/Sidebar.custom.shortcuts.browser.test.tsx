import {
  scopeProjectRef,
  scopedThreadKey,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { type ScopedThreadRef } from "@t3tools/contracts/environment";
import { compileResolvedKeybindingsConfig } from "@t3tools/shared/keybindings";
import { useRouter } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { appAtomRegistry } from "~/rpc/atomRegistry";
import { environmentThreadShells } from "~/state/threads";
import { useUiStateStore } from "~/uiStateStore";
import { render } from "../../../test/render";
import { makeThreadFixture } from "../../test-fixtures";
import { DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { useCustomCommandPaletteActions } from "../CustomCommandPaletteActions";
import { navigateToPreviousThread } from "./previousThreadNavigation";
import {
  draftRecencyKey,
  recordRecentThreadKey,
  resetRecentThreadHistory,
} from "./recentThreadHistory";
import { useCustomSidebarShortcuts } from "./useCustomSidebarShortcuts";

const remote = EnvironmentId.make("remote");
const envId = EnvironmentId.make("local");
const threads = [
  makeThreadFixture({ environmentId: remote, id: ThreadId.make("thread-a"), title: "Thread A" }),
  makeThreadFixture({ environmentId: envId, id: ThreadId.make("thread-b"), title: "Thread B" }),
  makeThreadFixture({ environmentId: envId, id: ThreadId.make("thread-c"), title: "Thread C" }),
];
const keybindings = compileResolvedKeybindingsConfig([
  { key: "alt+w", command: "thread.switchPrevious", when: "!terminalFocus && !previewFocus" },
]);

function ShortcutHarness() {
  const [active, setActive] = useState<ScopedThreadRef>(() =>
    scopeThreadRef(remote, ThreadId.make("thread-a")),
  );
  const routeKey = scopedThreadKey(active);
  const path = useRef("");
  useCustomSidebarShortcuts({
    routeRowKey: routeKey,
    routeTarget: { kind: "server", threadRef: active },
    routeThreadRef: active,
    threads: threads.filter((thread) => thread.environmentId === envId),
    operableEnvironments: new Set([envId]),
    keybindings,
    navigateToDraft: () => {},
    getPathname: () => path.current,
    navigateToThread: (ref) => {
      path.current = `/${ref.environmentId}/${ref.threadId}`;
      setActive(ref);
    },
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
  const visible = environmentThreadShells.visibleThreadShellsAtom;
  appAtomRegistry.ensureNode(visible).setInitialValue(threads);
  using _threads = { [Symbol.dispose]: appAtomRegistry.mount(visible) };
  using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
  await using screen = await render(<ShortcutHarness />, { router: false });

  await expect.element(screen.getByTestId("active-thread")).toHaveTextContent("thread-a");
  await userEvent.click(screen.getByRole("button", { name: "Go C" }));
  await expect.element(screen.getByTestId("active-thread")).toHaveTextContent("thread-c");

  const other = EnvironmentId.make("other");
  const { sidebarExcludedEnvironmentIds } = useUiStateStore.getState();
  using _restore = {
    [Symbol.dispose]: () => useUiStateStore.setState({ sidebarExcludedEnvironmentIds }),
  };
  useUiStateStore.setState({ sidebarExcludedEnvironmentIds: [remote, other] });
  await userEvent.keyboard("{Alt>}w{/Alt}");
  await expect.element(screen.getByTestId("active-thread")).toHaveTextContent("thread-a");
  expect(useUiStateStore.getState().sidebarExcludedEnvironmentIds).toEqual([other]);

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

function SubthreadHarness() {
  const router = useRouter();
  const child = scopeThreadRef(envId, ThreadId.make("thread-c"));
  const target = { kind: "server", threadRef: child } as const;
  const { switchPreviousAction } = useCustomCommandPaletteActions({
    activeThreadKey: scopedThreadKey(child),
    paletteRouteTarget: target,
  });
  useCustomSidebarShortcuts({
    routeRowKey: scopedThreadKey(scopeThreadRef(envId, ThreadId.make("thread-b"))),
    routeTarget: target,
    routeThreadRef: child,
    threads,
    operableEnvironments: new Set([envId]),
    keybindings,
    navigateToDraft: () => {},
    getPathname: () => router.state.location.pathname,
    navigateToThread: (ref) => router.navigate({ to: "/$environmentId/$threadId", params: ref }),
    onNeedsYouThreadActivate: () => {},
  });
  return (
    <button type="button" onClick={() => void switchPreviousAction.run()}>
      Previous
    </button>
  );
}

it.each(["Alt+W", "palette"])(
  "uses the child route as current when switching via %s",
  async (entry) => {
    resetRecentThreadHistory();
    const visible = environmentThreadShells.visibleThreadShellsAtom;
    appAtomRegistry.ensureNode(visible).setInitialValue(threads);
    using _threads = { [Symbol.dispose]: appAtomRegistry.mount(visible) };
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
    recordRecentThreadKey(scopedThreadKey(scopeThreadRef(remote, ThreadId.make("thread-a"))));
    recordRecentThreadKey(scopedThreadKey(scopeThreadRef(envId, ThreadId.make("thread-b"))));
    await using screen = await render(<SubthreadHarness />, { router: "/local/thread-c" });
    const previous = screen.getByRole("button", { name: "Previous" });
    await expect.element(previous).toBeVisible();
    if (entry === "Alt+W") await userEvent.keyboard("{Alt>}w{/Alt}");
    else await userEvent.click(previous);
    await vi.waitFor(() => expect(screen.router?.state.location.pathname).toBe("/local/thread-b"));
  },
);

it("reveals a previous draft only after the router reaches its environment", async () => {
  const initial = useComposerDraftStore.getState();
  const ui = useUiStateStore.getState();
  using _restore = {
    [Symbol.dispose]: () => {
      resetRecentThreadHistory();
      useComposerDraftStore.setState(initial);
      useUiStateStore.setState(ui);
    },
  };
  resetRecentThreadHistory();
  const draftId = DraftId.make("previous-draft");
  initial.setProjectDraftThreadId(
    scopeProjectRef(remote, ProjectId.make("remote-project")),
    draftId,
    { threadId: ThreadId.make("draft-thread") },
  );
  recordRecentThreadKey(draftRecencyKey(draftId));
  useUiStateStore.setState({ sidebarExcludedEnvironmentIds: [remote, envId] });
  let pathname = "/";
  const routes = {
    getPathname: () => pathname,
    navigateToThread: () => {},
    navigateToDraft: vi.fn(),
  };
  await expect(navigateToPreviousThread(null, routes)).resolves.toBe(false);
  routes.navigateToDraft.mockRejectedValueOnce(new Error("blocked"));
  await expect(navigateToPreviousThread(null, routes)).rejects.toThrow("blocked");
  expect(useUiStateStore.getState().sidebarExcludedEnvironmentIds).toEqual([remote, envId]);
  pathname = "/draft/previous-draft";
  await expect(navigateToPreviousThread(null, routes)).resolves.toBe(true);
  expect(routes.navigateToDraft).toHaveBeenCalledWith(draftId);
  expect(useUiStateStore.getState().sidebarExcludedEnvironmentIds).toEqual([envId]);
});
