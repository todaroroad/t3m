import "../../index.css";

import { RegistryContext } from "@effect/atom-react";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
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
import { describe, expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { SidebarProvider } from "../../components/ui/sidebar";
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
  const router = createRouter({
    routeTree: root.addChildren([indexRoute, threadRoute]),
    history: createMemoryHistory({ initialEntries: [initialPath] }),
    disableGlobalCatchBoundary: true,
  });

  return { router, publishThreads };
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

function regularRowByTitle(container: HTMLElement, title: string): HTMLElement | null {
  for (const li of container.querySelectorAll<HTMLElement>("li")) {
    if (li.hasAttribute("data-t3m-band")) continue;
    if (li.textContent?.includes(title)) return li;
  }
  return null;
}

describe("Real zero-mock T3mSidebar sticky-in-working completion & switch flows", () => {
  it("keeps an open already-read thread parked in 工作中 upon completion and releases it when switching to another thread", async () => {
    await page.viewport(1280, 800);
    await setLocale(DEFAULT_LOCALE);
    using stack = new DisposableStack();

    const { router, publishThreads } = createRealSidebarHarness(
      `/${ENV_ID}/thread-active`,
      [
        makeRunningThreadShell("thread-active", "当前运行会话"),
        makeIdleThreadShell("thread-other", "其他普通会话"),
      ],
      stack,
    );

    await using screen = await render(<RouterProvider router={router} />, {
      router: false,
      locale: false,
    });

    // 1. Running active thread renders inside 工作中 band
    await expect.poll(() => workingRowByTitle(screen.container, "当前运行会话")).not.toBeNull();

    // 2. Active thread finishes while already read (lastVisitedAt > completedAt, 0ms grace)
    publishThreads([
      makeCompletedThreadShell("thread-active", "当前运行会话", { alreadyRead: true }),
      makeIdleThreadShell("thread-other", "其他普通会话"),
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
    expect(regularRowByTitle(screen.container, "当前运行会话")).toBeNull();

    // 3. Real user click switches to another thread -> parked thread drops down to regular list
    await userEvent.click(screen.getByText("其他普通会话").first());

    await expect.poll(() => workingRowByTitle(screen.container, "当前运行会话")).toBeNull();
    await expect.poll(() => regularRowByTitle(screen.container, "当前运行会话")).not.toBeNull();
  });

  it("keeps a background-completed working thread parked when clicked, and releases it on next thread switch", async () => {
    await page.viewport(1280, 800);
    await setLocale(DEFAULT_LOCALE);
    using stack = new DisposableStack();

    const { router, publishThreads } = createRealSidebarHarness(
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

    await expect.poll(() => workingRowByTitle(screen.container, "后台完成会话")).not.toBeNull();

    // Finishes in background while user is on thread-other
    publishThreads([
      makeCompletedThreadShell("thread-bg", "后台完成会话", { alreadyRead: false }),
      makeIdleThreadShell("thread-other", "目标切换会话"),
    ]);
    await expect.poll(() => workingRowByTitle(screen.container, "后台完成会话")).not.toBeNull();

    // User clicks the completed working thread -> mark visited & navigate; must STAY in 工作中
    await userEvent.click(screen.getByText("后台完成会话").first());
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

    // User clicks thread-other -> thread-bg drops down into regular list
    await userEvent.click(screen.getByText("目标切换会话").first());
    await expect.poll(() => workingRowByTitle(screen.container, "后台完成会话")).toBeNull();
    await expect.poll(() => regularRowByTitle(screen.container, "后台完成会话")).not.toBeNull();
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
