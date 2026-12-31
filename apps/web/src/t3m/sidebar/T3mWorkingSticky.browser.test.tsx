import "../../index.css";

import { RegistryContext } from "@effect/atom-react";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import {
  presentThreadShell,
  type EnvironmentProject,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import * as DateTime from "effect/DateTime";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { GTProvider, setLocale } from "gt-react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { SidebarProvider } from "../../components/ui/sidebar";
import { DraftId, useComposerDraftStore } from "../../composerDraftStore";
import { __setClientSettingsForTests, getClientSettings } from "../../hooks/useSettings";
import { DEFAULT_LOCALE } from "../../i18n/locales";
import { environmentPresentations } from "../../state/presentation";
import { environmentProjects } from "../../state/projects";
import { environmentThreadShells } from "../../state/threads";
import { useUiStateStore } from "../../uiStateStore";
import T3mSidebar from "./T3mSidebar";
import { __resetHeldCompletedStateForTests } from "./t3mSidebarUiState";

const ENV_ID = EnvironmentId.make("local");
const PROJECT_ID = ProjectId.make("proj-sticky");
const CODEX_ID = ProviderInstanceId.make("codex");

// Fixed past timestamps (older than STALE_EXIT_MS = 60s) so inboxReturns grants 0ms continuation
// grace and tests never read wall-clock time: staying in 工作中 strictly proves sticky retention.
const T_CREATED = DateTime.makeUnsafe("2026-01-01T00:00:00.000Z");
const T_PINNED = DateTime.makeUnsafe("2026-01-01T01:00:00.000Z");
const T_PRIOR = DateTime.makeUnsafe("2026-01-01T09:50:00.000Z");
const T_STARTED = DateTime.makeUnsafe("2026-01-01T09:55:00.000Z");
const T_COMPLETED = DateTime.makeUnsafe("2026-01-01T09:58:00.000Z");
const T_VISITED_AFTER = DateTime.makeUnsafe("2026-01-01T09:59:00.000Z");

const PROJECT_ITEM: EnvironmentProject = {
  environmentId: ENV_ID,
  id: PROJECT_ID,
  title: "StickyTest",
  workspaceRoot: "/projects/sticky-test",
  repositoryIdentity: null,
  defaultModelSelection: null,
  scripts: [],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

function baseThreadShell(id: string, title: string): OrchestrationV2ThreadShell {
  const threadId = ThreadId.make(id);
  return {
    id: threadId,
    projectId: PROJECT_ID,
    title,
    providerInstanceId: CODEX_ID,
    modelSelection: { instanceId: CODEX_ID, model: "gpt-6.3-astra" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    lineage: { rootThreadId: threadId, parentThreadId: null, relationshipToParent: null },
    forkedFrom: null,
    activeProviderThreadId: null,
    createdBy: "user",
    creationSource: "web",
    latestRunId: null,
    activeRunId: null,
    status: "idle",
    pendingRuntimeRequest: null,
    latestVisibleMessage: null,
    latestUserMessageAt: null,
    hasActionableProposedPlan: false,
    itemCount: 1,
    visibleItemCount: 1,
    createdAt: T_CREATED,
    updatedAt: T_PRIOR,
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    lastVisitedAt: T_VISITED_AFTER,
    deletedAt: null,
  };
}

function makeRunningThreadShell(
  id: string,
  title: string,
  pinned = false,
): OrchestrationV2ThreadShell {
  const runId = RunId.make(`run-${id}`);
  return {
    ...baseThreadShell(id, title),
    latestRunId: runId,
    latestRunRequestedAt: T_STARTED,
    latestRunStartedAt: T_STARTED,
    latestRunCompletedAt: null,
    activeRunId: runId,
    activityRunStatus: "running",
    activityRunStartedAt: T_STARTED,
    status: "running",
    updatedAt: T_STARTED,
    lastVisitedAt: T_STARTED,
    pinnedAt: pinned ? T_PINNED : null,
  };
}

function makeCompletedThreadShell(
  id: string,
  title: string,
  options: { readonly alreadyRead: boolean; readonly pinned?: boolean },
): OrchestrationV2ThreadShell {
  const runId = RunId.make(`run-${id}`);
  return {
    ...baseThreadShell(id, title),
    latestRunId: runId,
    latestRunRequestedAt: T_STARTED,
    latestRunStartedAt: T_STARTED,
    latestRunCompletedAt: T_COMPLETED,
    activeRunId: null,
    status: "completed",
    updatedAt: T_COMPLETED,
    lastVisitedAt: options.alreadyRead ? T_VISITED_AFTER : T_PRIOR,
    pinnedAt: options.pinned ? T_PINNED : null,
  };
}

function makeIdleThreadShell(id: string, title: string): OrchestrationV2ThreadShell {
  return baseThreadShell(id, title);
}

function presentShells(
  threads: ReadonlyArray<OrchestrationV2ThreadShell>,
): ReadonlyArray<EnvironmentThreadShell> {
  return threads.map((thread) => presentThreadShell(ENV_ID, thread));
}

function createRealSidebarHarness(
  initialPath: string,
  initialThreads: ReadonlyArray<OrchestrationV2ThreadShell>,
  stack: DisposableStack,
) {
  __resetHeldCompletedStateForTests();
  stack.defer(() => __resetHeldCompletedStateForTests());

  const prevSettings = getClientSettings();
  stack.defer(() => __setClientSettingsForTests(prevSettings));
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    boringSidebarEnabled: false,
  });

  const prevUi = useUiStateStore.getState();
  stack.defer(() => useUiStateStore.setState(prevUi, true));
  useUiStateStore.setState({
    sidebarProjectScopeKeys: [],
    sidebarExcludedEnvironmentIds: [],
    threadLastVisitedAtById: {},
  });

  const baseRegistry = AtomRegistry.make();
  stack.defer(() => baseRegistry.dispose());

  const overrides = new Map<unknown, unknown>([
    [environmentProjects.projectsAtom, [PROJECT_ITEM]],
    [environmentThreadShells.delegatedUnderParentAtom, new Set<string>()],
    [environmentThreadShells.hiddenThreadKeysAtom, new Set<string>()],
    [environmentThreadShells.anyEnvironmentHidingAtom, false],
    [environmentPresentations.serverConfigsAtom, new Map()],
  ]);
  const listenersByAtom = new Map<unknown, Set<(value: unknown) => void>>();

  const shellAtoms = [
    environmentThreadShells.quietThreadShellsAtom,
    environmentThreadShells.visibleThreadShellsAtom,
    environmentThreadShells.threadShellsAtom,
  ] as const;

  const setShells = (threads: ReadonlyArray<OrchestrationV2ThreadShell>) => {
    const shells = presentShells(threads);
    for (const atom of shellAtoms) {
      overrides.set(atom, shells);
      const listeners = listenersByAtom.get(atom);
      if (listeners) {
        for (const fn of listeners) fn(shells);
      }
    }
  };
  setShells(initialThreads);

  const registry: AtomRegistry.AtomRegistry = {
    ...baseRegistry,
    get(atom) {
      if (overrides.has(atom)) return overrides.get(atom) as never;
      return baseRegistry.get(atom);
    },
    subscribe(atom, listener, options) {
      if (overrides.has(atom)) {
        let set = listenersByAtom.get(atom);
        if (!set) {
          set = new Set();
          listenersByAtom.set(atom, set);
        }
        set.add(listener as (value: unknown) => void);
        if (options?.immediate) {
          (listener as (value: unknown) => void)(overrides.get(atom));
        }
        return () => {
          set.delete(listener as (value: unknown) => void);
        };
      }
      return baseRegistry.subscribe(atom, listener, options);
    },
    mount(atom) {
      if (overrides.has(atom)) return () => {};
      return baseRegistry.mount(atom);
    },
  };

  function publishThreads(nextThreads: ReadonlyArray<OrchestrationV2ThreadShell>) {
    setShells(nextThreads);
  }

  let perfClockOffsetMs = 0;
  const origPerfNow = performance.now.bind(performance);
  const perfNowSpy = vi
    .spyOn(performance, "now")
    .mockImplementation(() => origPerfNow() + perfClockOffsetMs);
  stack.defer(() => perfNowSpy.mockRestore());
  function advanceShiftGuardClock(ms = 600) {
    perfClockOffsetMs += ms;
  }

  function RootView() {
    return (
      <RegistryContext.Provider value={registry}>
        <GTProvider>
          <SidebarProvider>
            <T3mSidebar routeReveal={{ observedKey: null, pendingKey: null }} />
          </SidebarProvider>
        </GTProvider>
      </RegistryContext.Provider>
    );
  }

  const root = createRootRoute({ component: RootView });
  const indexRoute = createRoute({ getParentRoute: () => root, path: "/" });
  const threadRoute = createRoute({
    getParentRoute: () => root,
    path: "/$environmentId/$threadId",
  });
  const draftRoute = createRoute({
    getParentRoute: () => root,
    path: "/draft/$draftId",
  });
  const router = createRouter({
    routeTree: root.addChildren([indexRoute, threadRoute, draftRoute]),
    history: createMemoryHistory({ initialEntries: [initialPath] }),
    disableGlobalCatchBoundary: true,
  });

  return { router, publishThreads, advanceShiftGuardClock };
}

function workingRowByTitle(container: HTMLElement, title: string): HTMLElement | null {
  for (const li of container.querySelectorAll<HTMLElement>('li[data-t3m-band="working"]')) {
    if (li.textContent?.includes(title)) return li;
  }
  return null;
}

function pinnedRowByTitle(container: HTMLElement, title: string): HTMLElement | null {
  for (const li of container.querySelectorAll<HTMLElement>('li[data-t3m-band="pinned"]')) {
    if (li.textContent?.includes(title)) return li;
  }
  return null;
}

function regularThreadRows(container: HTMLElement): HTMLElement[] {
  const rows: HTMLElement[] = [];
  for (const li of container.querySelectorAll<HTMLElement>("li")) {
    if (li.hasAttribute("data-t3m-band") || li.hasAttribute("data-t3m-recent-sep")) continue;
    if (li.querySelector("[data-sidebar-row]")) {
      rows.push(li);
    }
  }
  return rows;
}

function regularRowByTitle(container: HTMLElement, title: string): HTMLElement | null {
  for (const li of regularThreadRows(container)) {
    if (li.textContent?.includes(title)) return li;
  }
  return null;
}

describe("Real zero-mock T3mSidebar sticky-in-working completion & switch flows", () => {
  it("places a newly completed open thread at the top of 最近 while parking its 工作中 copy, clears on switch, and returns to 工作中 only on a new run", async () => {
    await page.viewport(1280, 800);
    await setLocale(DEFAULT_LOCALE);
    using stack = new DisposableStack();

    const olderA = makeIdleThreadShell("thread-older-a", "较早普通会话A");
    const olderB = {
      ...makeIdleThreadShell("thread-older-b", "较早普通会话B"),
      createdAt: DateTime.makeUnsafe("2026-01-01T00:10:00.000Z"),
      updatedAt: DateTime.makeUnsafe("2026-01-01T09:52:00.000Z"),
    };
    const { router, publishThreads, advanceShiftGuardClock } = createRealSidebarHarness(
      `/${ENV_ID}/thread-active`,
      [makeRunningThreadShell("thread-active", "当前运行会话"), olderA, olderB],
      stack,
    );

    await using screen = await render(<RouterProvider router={router} />, {
      router: false,
      locale: false,
    });

    // 1. Running active thread renders ONLY inside 工作中 band (NOT in 最近 yet)
    await expect
      .poll(() => workingRowByTitle(screen.container, "当前运行会话"))
      .toBeInstanceOf(HTMLElement);
    expect(regularRowByTitle(screen.container, "当前运行会话")).toBeNull();

    // 2. Active thread finishes while already read -> IMMEDIATELY lands at index 0 (top) of 最近
    //    while ALSO staying parked in 工作中 with 已完成 pill
    publishThreads([
      makeCompletedThreadShell("thread-active", "当前运行会话", { alreadyRead: true }),
      olderA,
      olderB,
    ]);

    await expect
      .poll(
        () =>
          workingRowByTitle(screen.container, "当前运行会话")?.querySelector(
            '[data-testid="sidebar-working-done-pill"]',
          ) ?? null,
      )
      .toBeInstanceOf(HTMLElement);
    expect(workingRowByTitle(screen.container, "当前运行会话")).toBeInstanceOf(HTMLElement);
    expect(regularRowByTitle(screen.container, "当前运行会话")).toBeInstanceOf(HTMLElement);
    expect(regularThreadRows(screen.container)[0]?.textContent).toContain("当前运行会话");

    // 3. Real user click switches to another thread -> 工作中 mirror disappears while 最近 top row remains
    advanceShiftGuardClock();
    await userEvent.click(screen.getByText("较早普通会话A").first());

    await expect.poll(() => workingRowByTitle(screen.container, "当前运行会话")).toBeNull();
    expect(regularThreadRows(screen.container)[0]?.textContent).toContain("当前运行会话");

    // 4. Starting a new run moves the thread back to 工作中 exclusively (leaves 最近 while running)
    publishThreads([makeRunningThreadShell("thread-active", "当前运行会话"), olderA, olderB]);
    await expect
      .poll(() => workingRowByTitle(screen.container, "当前运行会话"))
      .toBeInstanceOf(HTMLElement);
    expect(regularRowByTitle(screen.container, "当前运行会话")).toBeNull();
  });

  it("releases the 工作中 mirror when switching from a parked completed thread to an unsent draft", async () => {
    await page.viewport(1280, 800);
    await setLocale(DEFAULT_LOCALE);
    using stack = new DisposableStack();

    const prevDrafts = useComposerDraftStore.getState();
    stack.defer(() => useComposerDraftStore.setState(prevDrafts, true));
    const draftId = DraftId.make("draft-release-check");
    prevDrafts.setProjectDraftThreadId(scopeProjectRef(ENV_ID, PROJECT_ID), draftId, {
      threadId: ThreadId.make("draft-release-thread"),
    });
    prevDrafts.setPrompt(draftId, "切换去看的草稿");

    const { router, publishThreads } = createRealSidebarHarness(
      `/${ENV_ID}/thread-draft-switch`,
      [
        makeRunningThreadShell("thread-draft-switch", "完成后切草稿会话"),
        makeIdleThreadShell("thread-other", "其他会话"),
      ],
      stack,
    );

    await using screen = await render(<RouterProvider router={router} />, {
      router: false,
      locale: false,
    });

    await expect
      .poll(() => workingRowByTitle(screen.container, "完成后切草稿会话"))
      .toBeInstanceOf(HTMLElement);

    // Completes while open -> dual-shown in 工作中 (已完成) & top of 最近
    publishThreads([
      makeCompletedThreadShell("thread-draft-switch", "完成后切草稿会话", { alreadyRead: true }),
      makeIdleThreadShell("thread-other", "其他会话"),
    ]);
    await expect
      .poll(
        () =>
          workingRowByTitle(screen.container, "完成后切草稿会话")?.querySelector(
            '[data-testid="sidebar-working-done-pill"]',
          ) ?? null,
      )
      .toBeInstanceOf(HTMLElement);
    expect(regularThreadRows(screen.container)[0]?.textContent).toContain("完成后切草稿会话");

    // Click the real unsent draft row in 待编辑 -> triggers navigateToDraft & releases 工作中 mirror
    const draftRow = screen.getByTestId("sidebar-draft-row");
    await expect.element(draftRow).toBeInTheDocument();
    await userEvent.click(draftRow);

    await expect.poll(() => workingRowByTitle(screen.container, "完成后切草稿会话")).toBeNull();
    expect(regularRowByTitle(screen.container, "完成后切草稿会话")).toBeInstanceOf(HTMLElement);
  });

  it("dual-shows a background-completed thread in 工作中 & 最近, keeps it parked when clicked in 工作中, and clears 工作中 on switch", async () => {
    await page.viewport(1280, 800);
    await setLocale(DEFAULT_LOCALE);
    using stack = new DisposableStack();

    const { router, publishThreads, advanceShiftGuardClock } = createRealSidebarHarness(
      `/${ENV_ID}/thread-other`,
      [
        makeRunningThreadShell("thread-bg", "后台完成会话"),
        makeIdleThreadShell("thread-other", "目标切换会话"),
      ],
      stack,
    );

    await using screen = await render(<RouterProvider router={router} />, {
      router: false,
      locale: false,
    });

    // While running: ONLY in 工作中, NOT in 最近
    await expect.poll(() => workingRowByTitle(screen.container, "后台完成会话")).not.toBeNull();
    expect(regularRowByTitle(screen.container, "后台完成会话")).toBeNull();

    // Finishes in background while user is on thread-other -> IMMEDIATELY appears in BOTH 工作中 & 最近
    publishThreads([
      makeCompletedThreadShell("thread-bg", "后台完成会话", { alreadyRead: false }),
      makeIdleThreadShell("thread-other", "目标切换会话"),
    ]);
    await expect
      .poll(() => workingRowByTitle(screen.container, "后台完成会话"))
      .toBeInstanceOf(HTMLElement);
    await expect
      .poll(() => regularRowByTitle(screen.container, "后台完成会话"))
      .toBeInstanceOf(HTMLElement);

    // User clicks the 工作中 mirror -> mark visited & navigate; MUST stay in BOTH 工作中 (已完成) & 最近
    advanceShiftGuardClock();
    const workingMirrorRow = workingRowByTitle(screen.container, "后台完成会话")!;
    await userEvent.click(workingMirrorRow);
    publishThreads([
      makeCompletedThreadShell("thread-bg", "后台完成会话", { alreadyRead: true }),
      makeIdleThreadShell("thread-other", "目标切换会话"),
    ]);

    await expect
      .poll(
        () =>
          workingRowByTitle(screen.container, "后台完成会话")?.querySelector(
            '[data-testid="sidebar-working-done-pill"]',
          ) ?? null,
      )
      .toBeInstanceOf(HTMLElement);
    expect(workingRowByTitle(screen.container, "后台完成会话")).toBeInstanceOf(HTMLElement);
    expect(regularRowByTitle(screen.container, "后台完成会话")).toBeInstanceOf(HTMLElement);

    // User clicks thread-other -> 工作中 mirror vanishes while 最近 canonical row remains
    advanceShiftGuardClock();
    await userEvent.click(screen.getByText("目标切换会话").first());
    await expect.poll(() => workingRowByTitle(screen.container, "后台完成会话")).toBeNull();
    expect(regularRowByTitle(screen.container, "后台完成会话")).toBeInstanceOf(HTMLElement);
  });

  it("also releases the 工作中 mirror after the user clicks the completed thread directly in 最近 and then switches away", async () => {
    await page.viewport(1280, 800);
    await setLocale(DEFAULT_LOCALE);
    using stack = new DisposableStack();

    const { router, publishThreads, advanceShiftGuardClock } = createRealSidebarHarness(
      `/${ENV_ID}/thread-other`,
      [
        makeRunningThreadShell("thread-recent-click", "点最近会话"),
        makeIdleThreadShell("thread-other", "其他会话"),
      ],
      stack,
    );

    await using screen = await render(<RouterProvider router={router} />, {
      router: false,
      locale: false,
    });

    await expect
      .poll(() => workingRowByTitle(screen.container, "点最近会话"))
      .toBeInstanceOf(HTMLElement);

    // Completes in background -> dual-shown in 工作中 & 最近
    publishThreads([
      makeCompletedThreadShell("thread-recent-click", "点最近会话", { alreadyRead: false }),
      makeIdleThreadShell("thread-other", "其他会话"),
    ]);
    await expect
      .poll(() => regularRowByTitle(screen.container, "点最近会话"))
      .toBeInstanceOf(HTMLElement);
    expect(workingRowByTitle(screen.container, "点最近会话")).toBeInstanceOf(HTMLElement);

    // Click the canonical row directly inside 最近 -> stays parked in 工作中 while viewing
    advanceShiftGuardClock();
    const recentRow = regularRowByTitle(screen.container, "点最近会话")!;
    await userEvent.click(recentRow);
    publishThreads([
      makeCompletedThreadShell("thread-recent-click", "点最近会话", { alreadyRead: true }),
      makeIdleThreadShell("thread-other", "其他会话"),
    ]);
    await expect
      .poll(
        () =>
          workingRowByTitle(screen.container, "点最近会话")?.querySelector(
            '[data-testid="sidebar-working-done-pill"]',
          ) ?? null,
      )
      .toBeInstanceOf(HTMLElement);
    expect(regularRowByTitle(screen.container, "点最近会话")).toBeInstanceOf(HTMLElement);

    // Switch to another thread -> 工作中 mirror clears cleanly while 最近 row stays
    advanceShiftGuardClock();
    await userEvent.click(screen.getByText("其他会话").first());
    await expect.poll(() => workingRowByTitle(screen.container, "点最近会话")).toBeNull();
    expect(regularRowByTitle(screen.container, "点最近会话")).toBeInstanceOf(HTMLElement);
  });

  it("keeps a pinned thread's working mirror parked when it completes while open and releases the mirror on thread switch", async () => {
    await page.viewport(1280, 800);
    await setLocale(DEFAULT_LOCALE);
    using stack = new DisposableStack();

    const { router, publishThreads } = createRealSidebarHarness(
      `/${ENV_ID}/thread-pin`,
      [
        makeRunningThreadShell("thread-pin", "置顶镜像会话", true),
        makeIdleThreadShell("thread-other", "普通对比会话"),
      ],
      stack,
    );

    await using screen = await render(<RouterProvider router={router} />, {
      router: false,
      locale: false,
    });

    // Running pinned thread appears in BOTH 工作中 mirror and 置顶 band
    await expect.poll(() => workingRowByTitle(screen.container, "置顶镜像会话")).not.toBeNull();
    await expect.poll(() => pinnedRowByTitle(screen.container, "置顶镜像会话")).not.toBeNull();

    // Completes while open & already read -> mirror stays parked in 工作中 with 已完成 pill
    publishThreads([
      makeCompletedThreadShell("thread-pin", "置顶镜像会话", { alreadyRead: true, pinned: true }),
      makeIdleThreadShell("thread-other", "普通对比会话"),
    ]);

    await expect
      .poll(
        () =>
          workingRowByTitle(screen.container, "置顶镜像会话")?.querySelector(
            '[data-testid="sidebar-working-done-pill"]',
          ) ?? null,
      )
      .toBeInstanceOf(HTMLElement);
    expect(workingRowByTitle(screen.container, "置顶镜像会话")).toBeInstanceOf(HTMLElement);
    expect(pinnedRowByTitle(screen.container, "置顶镜像会话")).toBeInstanceOf(HTMLElement);

    // Switching to another thread releases the working mirror while canonical pinned row remains
    await userEvent.click(screen.getByText("普通对比会话").first());
    await expect.poll(() => workingRowByTitle(screen.container, "置顶镜像会话")).toBeNull();
    expect(pinnedRowByTitle(screen.container, "置顶镜像会话")).not.toBeNull();
  });
});
