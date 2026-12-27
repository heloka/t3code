import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, RunId, RuntimeRequestId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { makeThreadFixture } from "../../test-fixtures";
import { NeedsYouList, nextAttentionThread } from "./SidebarNeedsYou";

it("opens direct requests across live environments and drops resolved requests", async () => {
  const local = EnvironmentId.make("local");
  const remote = EnvironmentId.make("remote");
  const offline = EnvironmentId.make("offline");
  const parent = makeThreadFixture({
    environmentId: remote,
    id: ThreadId.make("parent"),
    title: "Parent summary",
    pendingSubagentRequest: "user_input",
  });
  const child = makeThreadFixture({
    environmentId: remote,
    id: ThreadId.make("child"),
    title: "Check cache counters",
    lineage: {
      parentThreadId: parent.id,
      rootThreadId: parent.id,
      relationshipToParent: "subagent",
    },
    hasPendingUserInput: true,
  });
  const question = {
    ...child,
    source: {
      ...child.source,
      pendingRuntimeRequest: {
        id: RuntimeRequestId.make("question"),
        kind: "user_input" as const,
        userOnly: true,
        createdAt: DateTime.makeUnsafe("2026-06-01T12:00:00Z"),
      },
    },
  };
  const approvalThread = makeThreadFixture({
    environmentId: local,
    title: "Fix launch script",
    hasPendingApprovals: true,
  });
  const approval = {
    ...approvalThread,
    source: {
      ...approvalThread.source,
      pendingRuntimeRequest: {
        id: RuntimeRequestId.make("approval"),
        kind: "command" as const,
        createdAt: DateTime.makeUnsafe("2026-06-01T12:02:00Z"),
      },
    },
  };
  const backgroundThread = makeThreadFixture({
    environmentId: remote,
    id: ThreadId.make("background"),
    title: "Complete sign-in",
    hasPendingApprovals: true,
    hasPendingUserInput: true,
    pendingUserInputAt: "2026-06-01T12:03:00Z",
    pendingBackgroundTasks: ["2026-06-01T12:03:00Z", "2026-06-01T12:01:00Z"].map(
      (needsUserActionAt, index) => ({
        taskId: `sign-in-${index}`,
        kind: "command" as const,
        awaited: true as const,
        needsUserAction: true as const,
        needsUserActionAt,
      }),
    ),
  });
  const backgroundWait = {
    ...backgroundThread,
    source: {
      ...backgroundThread.source,
      pendingRuntimeRequest: approval.source.pendingRuntimeRequest,
    },
  };
  const unread = makeThreadFixture({
    environmentId: local,
    id: ThreadId.make("unread"),
    title: "Ordinary unread",
    lastVisitedAt: null,
  });
  const disconnectedApproval = {
    ...approval,
    environmentId: offline,
    title: "Cached approval",
  };
  const activate = vi.fn();
  const sidebar = (pending: (typeof approvalThread)[], connected = true) => (
    <NeedsYouList
      liveEnvironmentIds={new Set([local, ...(connected ? [remote] : [])])}
      threads={[
        parent,
        { ...child, id: ThreadId.make("coordination") },
        unread,
        disconnectedApproval,
        ...pending,
      ]}
      operableEnvironments={new Set([local, remote, offline])}
      environmentLabelById={
        new Map([
          [local, "This Mac"],
          [remote, "Build server"],
        ])
      }
      onThreadActivate={activate}
    />
  );
  await using screen = await render(sidebar([approval, backgroundWait, question]));
  const toggle = screen.getByRole("button", { name: "Needs you 3" });
  const handleNext = screen.getByRole("button", { name: "Handle next" });
  await expect.element(toggle).toHaveAttribute("aria-expanded", "false");
  await userEvent.tab();
  await expect.element(toggle).toHaveFocus();
  await userEvent.tab();
  await expect.element(handleNext).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  expect(activate).toHaveBeenCalledExactlyOnceWith(scopeThreadRef(remote, child.id));
  await expect.element(toggle).toHaveAttribute("aria-expanded", "false");
  await toggle.click();
  await expect.element(toggle).toHaveAttribute("aria-expanded", "true");
  await expect.element(screen.getByText("Approval needed · This Mac")).toBeVisible();
  await userEvent.tab();
  await userEvent.tab();
  const row = screen.getByRole("button", {
    name: /Check cache counters Subagent needs an answer · Build server Waiting/,
  });
  await expect.element(row).toHaveFocus();
  await screen.rerender(sidebar([approval, backgroundWait]));
  await handleNext.click();
  expect(activate).toHaveBeenLastCalledWith(scopeThreadRef(remote, backgroundWait.id));
  await screen.rerender(sidebar([approval]));
  await handleNext.click();
  expect(activate).toHaveBeenLastCalledWith(scopeThreadRef(local, approval.id));
  await screen.rerender(sidebar([question]));
  await expect.element(screen.getByRole("button", { name: "Needs you 1" })).toBeVisible();
  await screen.rerender(sidebar([question], false));
  await expect.element(screen.getByRole("button", { name: /Needs you/ })).not.toBeInTheDocument();
  await screen.rerender(sidebar([approval]));
  await expect
    .element(screen.getByRole("button", { name: "Needs you 1" }))
    .toHaveAttribute("aria-expanded", "false");
  await screen.unmount();
});

it("visits pending requests before unread completions and respects the server read watermark", () => {
  const environmentId = EnvironmentId.make("local");
  const live = new Set([environmentId]);
  const pending = makeThreadFixture({
    environmentId,
    id: ThreadId.make("pending"),
    hasPendingApprovals: true,
  });
  const unread = makeThreadFixture({
    environmentId,
    id: ThreadId.make("done"),
    lastVisitedAt: "2026-06-01T11:00:00Z",
    latestRun: {
      runId: RunId.make("run"),
      status: "completed",
      assistantMessageId: null,
      requestedAt: "2026-06-01T11:01:00Z",
      startedAt: "2026-06-01T11:01:00Z",
      completedAt: "2026-06-01T11:02:00Z",
    },
  });
  const done = scopeThreadRef(environmentId, unread.id);
  const request = scopeThreadRef(environmentId, pending.id);
  const visits = { [scopedThreadKey(done)]: "2026-06-01T12:00:00Z" };
  expect(nextAttentionThread([unread, pending], live, live, null, visits)).toEqual(request);
  expect(
    nextAttentionThread([unread, pending], live, live, scopedThreadKey(request), visits),
  ).toEqual(done);
  expect(nextAttentionThread([unread], live, live, scopedThreadKey(done), visits)).toBeNull();
  expect(
    nextAttentionThread(
      [{ ...unread, lastVisitedAt: visits[scopedThreadKey(done)]! }],
      live,
      live,
      null,
      visits,
    ),
  ).toBeNull();
});
