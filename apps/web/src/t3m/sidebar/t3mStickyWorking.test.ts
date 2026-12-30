import { describe, expect, it } from "vite-plus/test";

import {
  __resetHeldCompletedStateForTests,
  acknowledgeHeldCompletedThread,
  clearStickyWorkingThread,
  isThreadHeldCompletedUnread,
  isThreadStickyInWorking,
  observeThreadCompletedHoldInRender,
  parkCompletedThreadInWorking,
  releaseStickyWorkingThreadIfLeft,
} from "./t3mSidebarUiState";

function withCleanStickyState(): Disposable {
  __resetHeldCompletedStateForTests();
  return {
    [Symbol.dispose]() {
      __resetHeldCompletedStateForTests();
    },
  };
}

describe("t3m sticky-in-working completed thread retention", () => {
  it("keeps a completed working thread parked while active and releases it when switching away", () => {
    using _cleanup = withCleanStickyState();
    const threadA = "env:thread-a";
    const threadB = "env:thread-b";

    // 1. Thread A is running, then completes in background
    expect(observeThreadCompletedHoldInRender(threadA, true, null)).toBe(false);
    expect(observeThreadCompletedHoldInRender(threadA, false, "run-1")).toBe(true);
    expect(isThreadHeldCompletedUnread(threadA, "run-1")).toBe(true);

    // 2. User opens Thread A -> park in 工作中 & clear unread hold
    parkCompletedThreadInWorking(threadA);
    acknowledgeHeldCompletedThread(threadA);
    expect(isThreadHeldCompletedUnread(threadA, "run-1")).toBe(false);
    expect(isThreadStickyInWorking(threadA, threadA)).toBe(true);
    expect(isThreadStickyInWorking(threadA, threadB)).toBe(false);

    // 3. Re-calling release with the same active thread keeps it parked
    releaseStickyWorkingThreadIfLeft(threadA);
    expect(isThreadStickyInWorking(threadA, threadA)).toBe(true);

    // 4. Switching to Thread B immediately releases Thread A
    releaseStickyWorkingThreadIfLeft(threadB);
    expect(isThreadStickyInWorking(threadA, threadA)).toBe(false);
  });

  it("releases previous parked thread when parking a different completed thread or opening a draft", () => {
    using _cleanup = withCleanStickyState();
    const threadA = "env:thread-a";
    const threadB = "env:thread-b";

    parkCompletedThreadInWorking(threadA);
    expect(isThreadStickyInWorking(threadA, threadA)).toBe(true);

    // Opening another completed thread in 工作中 parks B and releases A
    parkCompletedThreadInWorking(threadB);
    expect(isThreadStickyInWorking(threadA, threadA)).toBe(false);
    expect(isThreadStickyInWorking(threadB, threadB)).toBe(true);

    // Opening a draft (routeRowThreadKey === null) releases B
    releaseStickyWorkingThreadIfLeft(null);
    expect(isThreadStickyInWorking(threadB, threadB)).toBe(false);
  });

  it("clears sticky state and re-arms completion hold when a parked thread starts a new run", () => {
    using _cleanup = withCleanStickyState();
    const threadA = "env:thread-a";

    parkCompletedThreadInWorking(threadA);
    expect(isThreadStickyInWorking(threadA, threadA)).toBe(true);

    // New turn starts on A
    expect(observeThreadCompletedHoldInRender(threadA, true, null)).toBe(false);
    expect(isThreadStickyInWorking(threadA, threadA)).toBe(false);

    // Turn 2 completes while A is open -> held by transition again
    expect(observeThreadCompletedHoldInRender(threadA, false, "run-2")).toBe(true);

    // Explicit clear (e.g. settle / snooze) clears parked state
    parkCompletedThreadInWorking(threadA);
    clearStickyWorkingThread(threadA);
    expect(isThreadStickyInWorking(threadA, threadA)).toBe(false);
  });

  it("does not erase running-state tracking when acknowledging a currently running thread on route mount", () => {
    using _cleanup = withCleanStickyState();
    const threadPin = "env:thread-pin";

    // Thread is observed running on mount, then route effect calls acknowledgeHeldCompletedThread
    expect(observeThreadCompletedHoldInRender(threadPin, true, null)).toBe(false);
    acknowledgeHeldCompletedThread(threadPin);

    // When it subsequently finishes (even already read), running->completed transition still fires
    expect(observeThreadCompletedHoldInRender(threadPin, false, "run-pin-1")).toBe(true);
  });
});
