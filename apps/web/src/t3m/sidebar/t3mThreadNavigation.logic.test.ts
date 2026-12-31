import { describe, expect, it } from "vite-plus/test";

import {
  isDepartingRouteThread,
  resolveThreadDepartureCandidates,
  type SidebarNavigationSections,
} from "./t3mThreadNavigation.logic";

function makeSections(
  overrides: Partial<SidebarNavigationSections> = {},
): SidebarNavigationSections {
  return {
    favoriteKeys: null,
    workingOnlyKeys: [],
    pinnedKeys: [],
    activeKeys: [],
    snoozedKeys: [],
    settledKeys: [],
    settledKeySet: new Set(),
    snoozedKeySet: new Set(),
    ...overrides,
  };
}

describe("resolveThreadDepartureCandidates", () => {
  it("advances to the next Recent thread when settling a completed Recent[0] thread even with Working and Pinned threads above it", () => {
    const sections = makeSections({
      workingOnlyKeys: ["env:w-running"],
      pinnedKeys: ["env:pin-1", "env:pin-2"],
      activeKeys: ["env:recent-1", "env:recent-2", "env:recent-3"],
    });

    const candidates = resolveThreadDepartureCandidates({
      sections,
      anchorKey: "env:recent-1",
      action: "settle",
    });

    expect(candidates[0]).toBe("env:recent-2");
    expect(candidates).toEqual([
      "env:recent-2",
      "env:recent-3",
      "env:w-running",
      "env:pin-1",
      "env:pin-2",
    ]);
  });

  it("stays inside Recent by stepping up to the nearest remaining Recent row when settling the last Recent thread", () => {
    const sections = makeSections({
      workingOnlyKeys: ["env:w-running"],
      pinnedKeys: ["env:pin-1", "env:pin-2"],
      activeKeys: ["env:recent-1", "env:recent-2", "env:recent-3"],
    });

    const candidates = resolveThreadDepartureCandidates({
      sections,
      anchorKey: "env:recent-3",
      action: "settle",
    });

    expect(candidates).toEqual([
      "env:recent-2",
      "env:recent-1",
      "env:w-running",
      "env:pin-1",
      "env:pin-2",
    ]);
  });

  it("falls back to workingOnly then pinned only when Recent becomes completely empty", () => {
    const sections = makeSections({
      workingOnlyKeys: ["env:w-running"],
      pinnedKeys: ["env:pin-1"],
      activeKeys: ["env:recent-only"],
    });

    const candidates = resolveThreadDepartureCandidates({
      sections,
      anchorKey: "env:recent-only",
      action: "settle",
    });

    expect(candidates).toEqual(["env:w-running", "env:pin-1"]);
  });

  it("stops without wrapping for send-next at the end of Recent", () => {
    const sections = makeSections({
      workingOnlyKeys: ["env:w-running"],
      pinnedKeys: ["env:pin-1"],
      activeKeys: ["env:recent-1", "env:recent-2"],
    });

    expect(
      resolveThreadDepartureCandidates({
        sections,
        anchorKey: "env:recent-1",
        action: "send-next",
      }),
    ).toEqual(["env:recent-2"]);

    expect(
      resolveThreadDepartureCandidates({
        sections,
        anchorKey: "env:recent-2",
        action: "send-next",
      }),
    ).toEqual([]);
  });

  it("advances cleanly across pinned -> recent -> previous pinned when settling a pinned thread", () => {
    const sections = makeSections({
      workingOnlyKeys: ["env:w-running"],
      pinnedKeys: ["env:pin-1", "env:pin-2"],
      activeKeys: ["env:recent-1"],
    });

    expect(
      resolveThreadDepartureCandidates({
        sections,
        anchorKey: "env:pin-2",
        action: "settle",
      }),
    ).toEqual(["env:recent-1", "env:pin-1", "env:w-running"]);
  });

  it("advances cleanly across workingOnly -> recent -> previous workingOnly -> pinned when settling a running thread", () => {
    const sections = makeSections({
      workingOnlyKeys: ["env:w-1", "env:w-2"],
      pinnedKeys: ["env:pin-1"],
      activeKeys: ["env:recent-1"],
    });

    expect(
      resolveThreadDepartureCandidates({
        sections,
        anchorKey: "env:w-2",
        action: "settle",
      }),
    ).toEqual(["env:recent-1", "env:w-1", "env:pin-1"]);
  });

  it("stays strictly inside the active favorite folder and respects parked filtering per action", () => {
    const sections = makeSections({
      favoriteKeys: ["env:fav-1", "env:fav-2-settled", "env:fav-3", "env:fav-4"],
      pinnedKeys: ["env:outside-pin"],
      activeKeys: ["env:outside-recent"],
      settledKeySet: new Set(["env:fav-2-settled"]),
    });

    expect(
      resolveThreadDepartureCandidates({
        sections,
        anchorKey: "env:fav-1",
        action: "settle",
      }),
    ).toEqual(["env:fav-3", "env:fav-4"]);

    expect(
      resolveThreadDepartureCandidates({
        sections,
        anchorKey: "env:fav-4",
        action: "snooze",
      }),
    ).toEqual(["env:fav-3", "env:fav-1"]);

    // Deleting/archiving inside a favorite folder can still fall back to a settled favorite member
    // once no unsettled members remain.
    expect(
      resolveThreadDepartureCandidates({
        sections,
        anchorKey: "env:fav-1",
        action: "delete",
        coDepartingKeys: new Set(["env:fav-3", "env:fav-4"]),
      }),
    ).toEqual(["env:fav-2-settled"]);
  });

  it("excludes coDepartingKeys during batch settle or multi-select delete", () => {
    const sections = makeSections({
      activeKeys: ["env:r1", "env:r2", "env:r3", "env:r4"],
    });

    expect(
      resolveThreadDepartureCandidates({
        sections,
        anchorKey: "env:r1",
        action: "delete",
        coDepartingKeys: new Set(["env:r1", "env:r2", "env:r3"]),
      }),
    ).toEqual(["env:r4"]);
  });

  it("stays within settled shelf when deleting an already-settled thread, then falls back to Recent", () => {
    const sections = makeSections({
      activeKeys: ["env:r1"],
      settledKeys: ["env:s1", "env:s2", "env:s3"],
      settledKeySet: new Set(["env:s1", "env:s2", "env:s3"]),
    });

    expect(
      resolveThreadDepartureCandidates({
        sections,
        anchorKey: "env:s2",
        action: "delete",
      }),
    ).toEqual(["env:s3", "env:s1", "env:r1"]);
  });
});

describe("isDepartingRouteThread", () => {
  it("matches exact route thread or its listed sidebar ancestor (subagent child route)", () => {
    expect(
      isDepartingRouteThread({
        departingKey: "env:parent",
        currentRouteKey: "env:parent",
        currentListedRowKey: "env:parent",
      }),
    ).toBe(true);

    expect(
      isDepartingRouteThread({
        departingKey: "env:parent",
        currentRouteKey: "env:subagent-child",
        currentListedRowKey: "env:parent",
      }),
    ).toBe(true);

    expect(
      isDepartingRouteThread({
        departingKey: "env:other",
        currentRouteKey: "env:subagent-child",
        currentListedRowKey: "env:parent",
      }),
    ).toBe(false);

    expect(
      isDepartingRouteThread({
        departingKey: "env:parent",
        currentRouteKey: null,
        currentListedRowKey: null,
      }),
    ).toBe(false);
  });
});
