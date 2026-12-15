import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, RunId, ThreadId } from "@t3tools/contracts";
import { makeThreadFixture } from "../test-fixtures";
import { nextAttentionThread } from "./sidebar/SidebarNeedsYou";
import { describe, expect, it, vi } from "vite-plus/test";

import { render } from "../../test/render";
import { useSnoozeWakeClock } from "./Sidebar.logic";

const MOUNTED_AT_MS = Date.parse("2026-10-24T08:00:00.000Z");

function WakeClock(props: { readonly threads: ReadonlyArray<{ readonly snoozedUntil: string }> }) {
  return <output>{useSnoozeWakeClock(props.threads)}</output>;
}

describe("useSnoozeWakeClock", () => {
  it("settles in one step when many distinct wakes passed during a sleep", async () => {
    using now = vi.spyOn(Date, "now").mockReturnValue(MOUNTED_AT_MS);
    // More distinct wakes than React's 25 render-phase re-render limit.
    const threads = Array.from({ length: 40 }, (_, index) => ({
      snoozedUntil: new Date(MOUNTED_AT_MS + 1 + index * 60_000).toISOString(),
    }));
    await using screen = await render(<WakeClock threads={threads} />, {
      // A bare hook host; nothing here links or navigates.
      router: false,
    });
    await expect.element(screen.getByRole("status")).toHaveTextContent(String(MOUNTED_AT_MS));

    // The machine resumes after every wake has passed; the first wake's timer fires late.
    const resumedAtMs = MOUNTED_AT_MS + 24 * 60 * 60_000;
    now.mockReturnValue(resumedAtMs);

    // The clock lands on the last elapsed wake, so every woken thread has left the shelf.
    const lastWakeMs = MOUNTED_AT_MS + 1 + 39 * 60_000;
    await expect.element(screen.getByRole("status")).toHaveTextContent(String(lastWakeMs));
  });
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
