import "../../index.css";

import { RegistryContext } from "@effect/atom-react";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  presentThreadShell,
  type EnvironmentProject,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { EnvironmentId, ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { DEFAULT_CLIENT_SETTINGS, DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import { compileResolvedKeybindingsConfig, isMacPlatform } from "@t3tools/shared/keybindings";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { GTProvider, setLocale } from "gt-react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { act, render } from "../../../test/render";
import { planAdvanceToNextThread } from "../../advanceToNextThread";
import { type SidebarRouteReveal, useActiveRowReveal } from "../../components/sidebar/routeReveal";
import { SidebarProvider } from "../../components/ui/sidebar";
import { toastManager } from "../../components/ui/toast";
import { __setClientSettingsForTests, getClientSettings } from "../../hooks/useSettings";
import { DEFAULT_LOCALE } from "../../i18n/locales";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { environmentPresentations, environmentSummaries } from "../../state/presentation";
import { environmentProjects } from "../../state/projects";
import { environmentServerConfigsAtom, primaryServerKeybindingsAtom } from "../../state/server";
import { environmentSession } from "../../state/session";
import { environmentThreadShells, threadEnvironment } from "../../state/threads";
import { useThreadSelectionStore } from "../../threadSelectionStore";
import { useUiStateStore } from "../../uiStateStore";
import {
  createThreadFavoriteFolder,
  setActiveFavoriteFolderId,
  toggleThreadInFavoriteFolder,
  writeThreadFavoriteFolders,
} from "../favorites/threadFavoritesStore";
import T3mSidebar from "./T3mSidebar";
import {
  __resetHeldCompletedStateForTests,
  isThreadHeldCompletedUnread,
  isThreadStickyInWorking,
  setPinnedSectionCollapsed,
  setSidebarNoAutoLocate,
} from "./t3mSidebarUiState";

const ENV_ID = EnvironmentId.make("local");
const PROJ_A = ProjectId.make("proj-a");
const PROJ_B = ProjectId.make("proj-b");
const CODEX_ID = ProviderInstanceId.make("codex");

const T_CREATED = DateTime.makeUnsafe("2026-01-01T00:00:00.000Z");
const T_PINNED = DateTime.makeUnsafe("2026-01-01T01:00:00.000Z");
const T_PRIOR_1 = DateTime.makeUnsafe("2026-01-01T09:30:00.000Z");
const T_PRIOR_2 = DateTime.makeUnsafe("2026-01-01T09:40:00.000Z");
const T_PRIOR_3 = DateTime.makeUnsafe("2026-01-01T09:50:00.000Z");
const T_STARTED = DateTime.makeUnsafe("2026-01-01T09:55:00.000Z");
const T_COMPLETED = DateTime.makeUnsafe("2026-01-01T09:58:00.000Z");
const T_VISITED = DateTime.makeUnsafe("2026-01-01T09:59:00.000Z");

const PROJECTS: readonly EnvironmentProject[] = [
  {
    environmentId: ENV_ID,
    id: PROJ_A,
    title: "软件网站",
    workspaceRoot: "/projects/web",
    repositoryIdentity: null,
    defaultModelSelection: null,
    scripts: [],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
  {
    environmentId: ENV_ID,
    id: PROJ_B,
    title: "媒体创作的资源",
    workspaceRoot: "/projects/media",
    repositoryIdentity: null,
    defaultModelSelection: null,
    scripts: [],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
];

const TEST_KEYBINDINGS = compileResolvedKeybindingsConfig([
  { key: "mod+1", command: "thread.jump.1" },
  { key: "mod+2", command: "thread.jump.2" },
  { key: "mod+shift+[", command: "thread.previous" },
  { key: "mod+shift+]", command: "thread.next" },
]);

function makeBaseThread(
  id: string,
  title: string,
  options: {
    readonly projectId?: ProjectId;
    readonly updatedAt?: DateTime.Utc;
    readonly pinned?: boolean;
    readonly settled?: boolean;
    readonly parentThreadId?: ThreadId | null;
  } = {},
): OrchestrationV2ThreadShell {
  const threadId = ThreadId.make(id);
  const parentThreadId = options.parentThreadId ?? null;
  return {
    id: threadId,
    projectId: options.projectId ?? PROJ_A,
    title,
    providerInstanceId: CODEX_ID,
    modelSelection: { instanceId: CODEX_ID, model: "gpt-6.3-astra" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    lineage: {
      rootThreadId: parentThreadId ?? threadId,
      parentThreadId,
      relationshipToParent: parentThreadId ? "subagent" : null,
    },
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
    updatedAt: options.updatedAt ?? T_PRIOR_2,
    archivedAt: null,
    settledOverride: options.settled ? "settled" : null,
    settledAt: options.settled ? T_VISITED : null,
    pinnedAt: options.pinned ? T_PINNED : null,
    lastVisitedAt: T_VISITED,
    deletedAt: null,
  };
}

function makeRunningThread(
  id: string,
  title: string,
  projectId = PROJ_A,
): OrchestrationV2ThreadShell {
  const runId = RunId.make(`run-${id}`);
  return {
    ...makeBaseThread(id, title, { projectId, updatedAt: T_STARTED }),
    latestRunId: runId,
    latestRunRequestedAt: T_STARTED,
    latestRunStartedAt: T_STARTED,
    latestRunCompletedAt: null,
    activeRunId: runId,
    activityRunStatus: "running",
    activityRunStartedAt: T_STARTED,
    status: "running",
    lastVisitedAt: T_STARTED,
  };
}

function makeCompletedThread(
  id: string,
  title: string,
  options: { readonly alreadyRead?: boolean; readonly projectId?: ProjectId } = {},
): OrchestrationV2ThreadShell {
  const runId = RunId.make(`run-${id}`);
  return {
    ...makeBaseThread(id, title, {
      projectId: options.projectId ?? PROJ_A,
      updatedAt: T_COMPLETED,
    }),
    latestRunId: runId,
    latestRunRequestedAt: T_STARTED,
    latestRunStartedAt: T_STARTED,
    latestRunCompletedAt: T_COMPLETED,
    activeRunId: null,
    status: "completed",
    lastVisitedAt: options.alreadyRead ? T_VISITED : T_PRIOR_1,
  };
}

function presentShells(
  threads: ReadonlyArray<OrchestrationV2ThreadShell>,
): ReadonlyArray<EnvironmentThreadShell> {
  return threads.map((t) => presentThreadShell(ENV_ID, t));
}

async function findRowCard(
  container: HTMLElement,
  title: string,
  section?: "active" | "pinned" | "working",
): Promise<{ li: HTMLElement; card: HTMLElement }> {
  const selector = section ? `li[data-sidebar-section="${section}"]` : "li[data-sidebar-section]";
  for (const li of container.querySelectorAll<HTMLElement>(selector)) {
    if (!li.textContent?.includes(title)) continue;
    const card = li.querySelector<HTMLElement>("[data-sidebar-row]");
    if (card) return { li, card };
  }
  throw new Error(`Could not find row "${title}" (section=${section ?? "any"})`);
}

async function hoverAndClickRowSettle(
  container: HTMLElement,
  title: string,
  section?: "active" | "pinned" | "working",
): Promise<void> {
  const { li, card } = await findRowCard(container, title, section);
  const btn = li.querySelector<HTMLButtonElement>('button[aria-label="Settle thread"]');
  if (!btn) {
    throw new Error(`Could not find Settle button for row "${title}"`);
  }
  await userEvent.hover(card);
  await userEvent.click(btn);
}

async function rightClickAndChooseMenuItem(
  container: HTMLElement,
  title: string,
  menuLabelPattern: RegExp,
  section?: "active" | "pinned" | "working",
): Promise<void> {
  const { card } = await findRowCard(container, title, section);
  const rect = card.getBoundingClientRect();
  await act(async () => {
    card.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        button: 2,
        clientX: rect.left + rect.width / 2,
        clientY: rect.top + rect.height / 2,
      }),
    );
  });
  let targetItem: HTMLElement | null = null;
  await vi.waitFor(() => {
    const items = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]'));
    targetItem = items.find((item) => menuLabelPattern.test(item.textContent ?? "")) ?? null;
    expect(targetItem).not.toBeNull();
  });
  await userEvent.click(targetItem!);
}

async function hoverAndClickRowSnoozeFirstPreset(
  container: HTMLElement,
  title: string,
  section?: "active" | "pinned" | "working",
): Promise<void> {
  const { li, card } = await findRowCard(container, title, section);
  const btn = li.querySelector<HTMLButtonElement>('button[aria-label="Snooze thread"]');
  if (!btn) {
    throw new Error(`Could not find Snooze button for row "${title}"`);
  }
  await userEvent.hover(card);
  await userEvent.click(btn);
  let firstPreset: HTMLElement | null = null;
  await vi.waitFor(() => {
    firstPreset = document.querySelector<HTMLElement>('[role="menuitem"]');
    expect(firstPreset).not.toBeNull();
  });
  await userEvent.click(firstPreset!);
}

function createDepartureHarness(
  initialPath: string,
  initialThreads: ReadonlyArray<OrchestrationV2ThreadShell>,
  stack: DisposableStack,
  options: {
    readonly delegatedUnderParent?: ReadonlySet<string>;
    readonly settleShouldFail?: () => boolean;
    readonly sidebarProjectScopeKeys?: readonly string[];
  } = {},
) {
  __resetHeldCompletedStateForTests();
  writeThreadFavoriteFolders([]);
  setActiveFavoriteFolderId(null);
  setPinnedSectionCollapsed(false, "all");
  setPinnedSectionCollapsed(false, "scoped");
  setSidebarNoAutoLocate(false);
  stack.defer(() => {
    __resetHeldCompletedStateForTests();
    writeThreadFavoriteFolders([]);
    setActiveFavoriteFolderId(null);
    setSidebarNoAutoLocate(false);
  });

  const prevSettings = getClientSettings();
  stack.defer(() => __setClientSettingsForTests(prevSettings));

  let perfClockOffsetMs = 0;
  const origPerfNow = performance.now.bind(performance);
  const perfNowSpy = vi
    .spyOn(performance, "now")
    .mockImplementation(() => origPerfNow() + perfClockOffsetMs);
  stack.defer(() => perfNowSpy.mockRestore());
  const advanceShiftGuardClock = (ms = 600) => {
    perfClockOffsetMs += ms;
  };
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    boringSidebarEnabled: false,
    confirmThreadArchive: false,
    confirmThreadDelete: false,
  });
  useThreadSelectionStore.getState().clearSelection();
  stack.defer(() => useThreadSelectionStore.getState().clearSelection());

  const prevUi = useUiStateStore.getState();
  stack.defer(() => useUiStateStore.setState(prevUi, true));
  useUiStateStore.setState({
    sidebarProjectScopeKeys: [...(options.sidebarProjectScopeKeys ?? [])],
    sidebarExcludedEnvironmentIds: [],
    threadLastVisitedAtById: {},
  });

  const serverConfigMap = new Map([
    [
      ENV_ID,
      {
        environment: { capabilities: {} },
        providers: [],
        settings: {
          ...DEFAULT_SERVER_SETTINGS,
          workflowsEnabled: false,
          defaultThreadEnvMode: "local" as const,
        },
      },
    ],
  ]);
  const sessionGranted = AsyncResult.success({
    authenticated: true,
    scopes: [AuthOrchestrationOperateScope],
  });
  const envSessionAtom = Atom.make(sessionGranted);
  const sessionAtomSpy = vi
    .spyOn(environmentSession, "sessionStateAtom")
    .mockReturnValue(envSessionAtom as never);
  stack.defer(() => sessionAtomSpy.mockRestore());
  const envThreadRefsAtom = environmentThreadShells.environmentThreadRefsAtom(ENV_ID);
  const baseRegistry = AtomRegistry.make();
  stack.defer(() => baseRegistry.dispose());
  let currentThreads = [...initialThreads];
  let currentShells: ReadonlyArray<EnvironmentThreadShell> = presentShells(initialThreads);

  const buildShellAtomMap = () => {
    const map = new Map<unknown, EnvironmentThreadShell>();
    for (const shell of currentShells) {
      map.set(
        environmentThreadShells.threadShellAtom(scopeThreadRef(shell.environmentId, shell.id)),
        shell,
      );
    }
    return map;
  };
  let threadShellAtomMap = buildShellAtomMap();

  const origAppGet = appAtomRegistry.get.bind(appAtomRegistry);
  const appRegistryGetSpy = vi.spyOn(appAtomRegistry, "get").mockImplementation(((
    atom: unknown,
  ) => {
    if (atom === environmentServerConfigsAtom) return serverConfigMap;
    if (atom === envSessionAtom) return sessionGranted;
    if (atom === environmentProjects.projectsAtom) return PROJECTS;
    if (atom === environmentSummaries.connectedEnvironmentIdsAtom) return [ENV_ID];
    if (atom === envThreadRefsAtom) {
      return currentShells.map((shell) => scopeThreadRef(shell.environmentId, shell.id));
    }
    if (threadShellAtomMap.has(atom)) return threadShellAtomMap.get(atom)!;
    if (atom === environmentThreadShells.threadShellsAtom) return currentShells;
    return origAppGet(atom as never);
  }) as never);
  stack.defer(() => {
    appRegistryGetSpy.mockRestore();
  });

  const overrides = new Map<unknown, unknown>([
    [environmentProjects.projectsAtom, PROJECTS],
    [environmentSummaries.connectedEnvironmentIdsAtom, [ENV_ID]],
    [primaryServerKeybindingsAtom, TEST_KEYBINDINGS],
    [envSessionAtom, sessionGranted],
    [
      environmentThreadShells.delegatedUnderParentAtom,
      options.delegatedUnderParent ?? new Set<string>(),
    ],
    [environmentThreadShells.hiddenThreadKeysAtom, new Set<string>()],
    [environmentThreadShells.anyEnvironmentHidingAtom, false],
    [environmentPresentations.serverConfigsAtom, serverConfigMap],
    [environmentServerConfigsAtom, serverConfigMap],
  ]);
  const listenersByAtom = new Map<unknown, Set<(value: unknown) => void>>();

  const shellAtoms = [
    environmentThreadShells.quietThreadShellsAtom,
    environmentThreadShells.visibleThreadShellsAtom,
    environmentThreadShells.threadShellsAtom,
  ] as const;

  const publishThreads = (nextThreads: ReadonlyArray<OrchestrationV2ThreadShell>) => {
    currentThreads = [...nextThreads];
    const shells = presentShells(nextThreads);
    currentShells = shells;
    threadShellAtomMap = buildShellAtomMap();
    for (const atom of shellAtoms) {
      overrides.set(atom, shells);
      const listeners = listenersByAtom.get(atom);
      if (listeners) {
        for (const fn of listeners) fn(shells);
      }
    }
  };
  publishThreads(initialThreads);

  const settleCalls: string[] = [];
  const snoozeCalls: string[] = [];
  const archiveCalls: string[] = [];
  const deleteCalls: string[] = [];
  let completedSettleAttempts = 0;

  const settleRunSpy = vi.spyOn(threadEnvironment.settle, "run").mockImplementation(((
    _registry: unknown,
    payload: { readonly input: { readonly threadId: ThreadId } },
  ) => {
    const id = payload.input.threadId;
    settleCalls.push(id);
    if (options.settleShouldFail?.()) {
      return Effect.fail({
        _tag: "SimulatedSettleError" as const,
        message: "simulated settle failure",
      }).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            completedSettleAttempts += 1;
          }),
        ),
      ) as never;
    }
    return Effect.sync(() => {
      publishThreads(
        currentThreads.map((t) =>
          t.id === id ? { ...t, settledOverride: "settled", settledAt: T_VISITED } : t,
        ),
      );
      completedSettleAttempts += 1;
    }) as never;
  }) as never);

  const snoozeRunSpy = vi.spyOn(threadEnvironment.snooze, "run").mockImplementation(((
    _registry: unknown,
    payload: { readonly input: { readonly threadId: ThreadId; readonly snoozedUntil: string } },
  ) => {
    const id = payload.input.threadId;
    snoozeCalls.push(id);
    return Effect.sync(() => {
      publishThreads(
        currentThreads.map((t) =>
          t.id === id
            ? {
                ...t,
                snoozedAt: T_VISITED,
                snoozedUntil: DateTime.makeUnsafe(payload.input.snoozedUntil),
              }
            : t,
        ),
      );
    }) as never;
  }) as never);

  const archiveRunSpy = vi.spyOn(threadEnvironment.archive, "run").mockImplementation(((
    _registry: unknown,
    payload: { readonly input: { readonly threadId: ThreadId } },
  ) => {
    const id = payload.input.threadId;
    archiveCalls.push(id);
    return Effect.sync(() => {
      publishThreads(
        currentThreads.map((t) => (t.id === id ? { ...t, archivedAt: T_VISITED } : t)),
      );
    }) as never;
  }) as never);

  const deleteRunSpy = vi.spyOn(threadEnvironment.delete, "run").mockImplementation(((
    _registry: unknown,
    payload: { readonly input: { readonly threadId: ThreadId } },
  ) => {
    const id = payload.input.threadId;
    deleteCalls.push(id);
    return Effect.sync(() => {
      publishThreads(currentThreads.filter((t) => t.id !== id));
    }) as never;
  }) as never);

  stack.defer(() => {
    settleRunSpy.mockRestore();
    snoozeRunSpy.mockRestore();
    archiveRunSpy.mockRestore();
    deleteRunSpy.mockRestore();
  });

  const grantedEnvSet = new Set<EnvironmentId>([ENV_ID]);
  const isGrantedEnvSetAtom = (atom: unknown): boolean => {
    if (typeof atom !== "object" || atom === null || !("label" in atom)) return false;
    const rawLabel = (atom as { readonly label?: unknown }).label;
    const label = Array.isArray(rawLabel) ? rawLabel[0] : rawLabel;
    return (
      typeof label === "string" &&
      (label.startsWith("web-environments-with-scope:") ||
        label === "web-server-config-environment-ids")
    );
  };

  const registryProxy = new Proxy(baseRegistry, {
    get(target, prop, receiver) {
      if (prop === "get") {
        return (atom: unknown) => {
          if (overrides.has(atom)) return overrides.get(atom);
          if (isGrantedEnvSetAtom(atom)) return grantedEnvSet;
          return target.get(atom as never);
        };
      }
      if (prop === "set") {
        return (atom: unknown, value: unknown) => target.set(atom as never, value as never);
      }
      if (prop === "mount") {
        return (atom: unknown) => {
          if (overrides.has(atom) || isGrantedEnvSetAtom(atom)) return () => {};
          return target.mount(atom as never);
        };
      }
      if (prop === "subscribe") {
        return (atom: unknown, listener: (value: unknown) => void, opts?: unknown) => {
          if (isGrantedEnvSetAtom(atom)) {
            if ((opts as { immediate?: boolean } | undefined)?.immediate) {
              listener(grantedEnvSet);
            }
            return () => {};
          }
          if (overrides.has(atom)) {
            let set = listenersByAtom.get(atom);
            if (!set) {
              set = new Set();
              listenersByAtom.set(atom, set);
            }
            set.add(listener);
            if ((opts as { immediate?: boolean } | undefined)?.immediate) {
              listener(overrides.get(atom));
            }
            return () => {
              set?.delete(listener);
            };
          }
          return target.subscribe(atom as never, listener as never, opts as never);
        };
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });

  const rootRoute = createRootRoute({
    component: () => (
      <RegistryContext.Provider value={registryProxy}>
        <GTProvider locale={DEFAULT_LOCALE}>
          <SidebarProvider defaultOpen>
            <div style={{ width: 320, height: 640, display: "flex" }}>
              <T3mSidebar routeReveal={{ observedKey: null, pendingKey: null }} />
            </div>
          </SidebarProvider>
        </GTProvider>
      </RegistryContext.Provider>
    ),
  });
  const indexRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/",
    component: () => null,
  });
  const threadRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/$environmentId/$threadId",
    component: () => null,
  });
  const draftRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/draft/$draftId",
    component: () => null,
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([indexRoute, threadRoute, draftRoute]),
    history: createMemoryHistory({ initialEntries: [initialPath] }),
  });

  return {
    router,
    publishThreads,
    advanceShiftGuardClock,
    getThreads: () => currentThreads,
    settleCalls,
    snoozeCalls,
    archiveCalls,
    deleteCalls,
    getCompletedSettleAttempts: () => completedSettleAttempts,
  };
}

describe("T3mSidebar departure navigation & cleanup (real Chromium)", () => {
  it("clicking the real Settle button on a completed Recent[0] card jumps to the new first Recent thread (not Working or Pinned) and clears held-completed state", async () => {
    setLocale(DEFAULT_LOCALE);
    using stack = new DisposableStack();

    const wRunning = makeRunningThread("w-running", "后台运行中");
    const pin1 = makeBaseThread("pin-1", "置顶对话一", { pinned: true, updatedAt: T_PRIOR_3 });
    const recent1Running = makeRunningThread("recent-1", "Mobile Runner 安装");
    const recent2 = makeBaseThread("recent-2", "AI 生图镜头与转场提示词", {
      projectId: PROJ_B,
      updatedAt: T_PRIOR_2,
    });
    const recent3 = makeBaseThread("recent-3", "AI 工作箱", { updatedAt: T_PRIOR_1 });

    const harness = createDepartureHarness(
      "/local/recent-1",
      [wRunning, pin1, recent1Running, recent2, recent3],
      stack,
    );

    await using screen = await render(<RouterProvider router={harness.router} />, {
      router: false,
    });
    await expect.element(page.getByText("Mobile Runner 安装").first()).toBeVisible();

    const recent1Done = makeCompletedThread("recent-1", "Mobile Runner 安装", {
      alreadyRead: true,
    });
    harness.publishThreads([wRunning, pin1, recent1Done, recent2, recent3]);
    await expect.element(page.getByText("已完成")).toBeVisible();

    const recent1Key = scopedThreadKey(scopeThreadRef(ENV_ID, ThreadId.make("recent-1")));
    expect(isThreadStickyInWorking(recent1Key, recent1Key)).toBe(true);
    harness.advanceShiftGuardClock();

    // Click the actual Settle button rendered on the Recent[0] card.
    await hoverAndClickRowSettle(screen.container, "Mobile Runner 安装", "active");

    await vi.waitFor(() => {
      expect(harness.settleCalls).toEqual(["recent-1"]);
      expect(harness.router.state.location.pathname).toBe("/local/recent-2");
    });

    expect(isThreadStickyInWorking(recent1Key, recent1Key)).toBe(false);
    expect(isThreadHeldCompletedUnread(recent1Key, "run-recent-1")).toBe(false);
  });

  it("clicking Settle preserves sticky working mirror on failure, and steps up inside Recent (not Pinned) when settling the last Recent row", async () => {
    setLocale(DEFAULT_LOCALE);
    using stack = new DisposableStack();

    let shouldFail = true;
    const pin1 = makeBaseThread("pin-1", "置顶对话", { pinned: true, updatedAt: T_PRIOR_3 });
    const recent1 = makeBaseThread("recent-1", "最近第一条", { updatedAt: T_PRIOR_3 });
    const recent2Running = makeRunningThread("recent-2", "最近最后一条");

    const harness = createDepartureHarness(
      "/local/recent-2",
      [pin1, recent1, recent2Running],
      stack,
      { settleShouldFail: () => shouldFail },
    );

    await using screen = await render(<RouterProvider router={harness.router} />, {
      router: false,
    });
    await expect.element(page.getByText("最近最后一条").first()).toBeVisible();

    const recent2Done = makeCompletedThread("recent-2", "最近最后一条", { alreadyRead: true });
    harness.publishThreads([pin1, recent1, recent2Done]);
    await expect.element(page.getByText("已完成")).toBeVisible();

    const recent2Key = scopedThreadKey(scopeThreadRef(ENV_ID, ThreadId.make("recent-2")));
    expect(isThreadStickyInWorking(recent2Key, recent2Key)).toBe(true);
    harness.advanceShiftGuardClock();

    // 1) Click real Settle button while server fails -> error toast, stays on recent-2, keeps sticky mirror.
    using toastAddSpy = vi.spyOn(toastManager, "add");
    await hoverAndClickRowSettle(screen.container, "最近最后一条", "active");
    await vi.waitFor(() => {
      expect(harness.getCompletedSettleAttempts()).toBe(1);
      expect(toastAddSpy).toHaveBeenCalledTimes(1);
    });
    expect(harness.settleCalls).toEqual(["recent-2"]);
    expect(harness.router.state.location.pathname).toBe("/local/recent-2");
    expect(isThreadStickyInWorking(recent2Key, recent2Key)).toBe(true);

    // 2) Click real Settle button on success -> steps up to recent-1 (NOT pin-1).
    shouldFail = false;
    await hoverAndClickRowSettle(screen.container, "最近最后一条", "active");
    await vi.waitFor(() => {
      expect(harness.router.state.location.pathname).toBe("/local/recent-1");
    });
  });

  it("real sidebar context-menu Archive and multi-select Delete navigate across projects via departure planner and clear held-completed state", async () => {
    setLocale(DEFAULT_LOCALE);
    using stack = new DisposableStack();

    const recentARunning = makeRunningThread("recent-a", "项目A唯一会话", PROJ_A);
    const recentB = makeBaseThread("recent-b", "项目B紧邻会话", {
      projectId: PROJ_B,
      updatedAt: T_PRIOR_2,
    });
    const recentC = makeBaseThread("recent-c", "同批待删会话", {
      projectId: PROJ_B,
      updatedAt: T_PRIOR_1,
    });
    const recentD = makeBaseThread("recent-d", "跨项目幸存会话", {
      projectId: PROJ_A,
      updatedAt: T_CREATED,
    });

    const harness = createDepartureHarness(
      "/local/recent-a",
      [recentARunning, recentB, recentC, recentD],
      stack,
    );
    await using screen = await render(<RouterProvider router={harness.router} />, {
      router: false,
    });
    await expect.element(page.getByText("项目A唯一会话").first()).toBeVisible();

    const recentADone = makeCompletedThread("recent-a", "项目A唯一会话", {
      projectId: PROJ_A,
      alreadyRead: true,
    });
    harness.publishThreads([recentADone, recentB, recentC, recentD]);
    await expect.element(page.getByText("已完成")).toBeVisible();

    const recentAKey = scopedThreadKey(scopeThreadRef(ENV_ID, ThreadId.make("recent-a")));
    expect(isThreadStickyInWorking(recentAKey, recentAKey)).toBe(true);
    harness.advanceShiftGuardClock();

    // 1) Real right-click -> Archive -> navigates to recent-b (NOT blank draft) and clears sticky/held state.
    await rightClickAndChooseMenuItem(screen.container, "项目A唯一会话", /Archive/i, "active");
    await vi.waitFor(() => {
      expect(harness.archiveCalls).toEqual(["recent-a"]);
      expect(harness.router.state.location.pathname).toBe("/local/recent-b");
    });
    expect(isThreadStickyInWorking(recentAKey, recentAKey)).toBe(false);
    expect(isThreadHeldCompletedUnread(recentAKey, "run-recent-a")).toBe(false);

    // 2) Real Mod+click multi-select of recent-b + recent-c -> right-click -> Delete (2) -> skips recent-c and lands on cross-project recent-d.
    harness.advanceShiftGuardClock();
    const mod = isMacPlatform(navigator.platform) ? "Meta" : "Control";
    const rowB = await findRowCard(screen.container, "项目B紧邻会话", "active");
    const rowC = await findRowCard(screen.container, "同批待删会话", "active");
    await userEvent.click(rowB.card, { modifiers: [mod] });
    await userEvent.click(rowC.card, { modifiers: [mod] });
    await rightClickAndChooseMenuItem(screen.container, "项目B紧邻会话", /Delete \(2\)/i, "active");
    await vi.waitFor(() => {
      expect(harness.deleteCalls).toContain("recent-b");
      expect(harness.deleteCalls).toContain("recent-c");
      expect(harness.router.state.location.pathname).toBe("/local/recent-d");
    });
  });

  it("real Snooze menu button and send-next both anchor on Recent (not Working/Pinned mirrors), and send-next stops without wrapping at end of Recent", async () => {
    setLocale(DEFAULT_LOCALE);
    using stack = new DisposableStack();

    const wRunning = makeRunningThread("w-running", "运行中会话");
    const pin1 = makeBaseThread("pin-1", "置顶会话", { pinned: true, updatedAt: T_PRIOR_3 });
    const recent1Running = makeRunningThread("recent-1", "刚完成最近一");
    const recent2 = makeBaseThread("recent-2", "最近第二条", { updatedAt: T_PRIOR_2 });

    const harness = createDepartureHarness(
      "/local/recent-1",
      [wRunning, pin1, recent1Running, recent2],
      stack,
    );
    await using screen = await render(<RouterProvider router={harness.router} />, {
      router: false,
    });
    await expect.element(page.getByText("刚完成最近一").first()).toBeVisible();

    const recent1Done = makeCompletedThread("recent-1", "刚完成最近一", { alreadyRead: true });
    harness.publishThreads([wRunning, pin1, recent1Done, recent2]);
    await expect.element(page.getByText("已完成")).toBeVisible();

    // 1) Send-and-next lifecycle (mirrors useComposerSend: snapshot before turn starts, then advance after turn starts and moves thread back to 工作中).
    const advanceFrom1 = planAdvanceToNextThread(scopeThreadRef(ENV_ID, ThreadId.make("recent-1")));
    expect(advanceFrom1).not.toBeNull();
    harness.publishThreads([wRunning, pin1, recent1Running, recent2]);
    advanceFrom1!();
    await vi.waitFor(() => {
      expect(harness.router.state.location.pathname).toBe("/local/recent-2");
    });
    await expect
      .element(page.getByRole("button", { name: /最近第二条/ }))
      .toHaveAttribute("aria-current", "page");

    // 2) Send-and-next at the last Recent row (recent-2) stops without wrapping back to recent-1 or pin-1.
    const advanceFromEnd = planAdvanceToNextThread(
      scopeThreadRef(ENV_ID, ThreadId.make("recent-2")),
    );
    expect(advanceFromEnd).not.toBeNull();
    advanceFromEnd!();
    await vi.waitFor(() => {
      expect(harness.router.state.location.pathname).toMatch(/^\/draft\//);
    });

    // 3) Return to completed recent-1 and click real Snooze button + preset -> advances to recent-2 and clears sticky/held state.
    harness.publishThreads([wRunning, pin1, recent1Done, recent2]);
    await harness.router.navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId: ENV_ID, threadId: ThreadId.make("recent-1") },
    });
    await vi.waitFor(() => {
      expect(harness.router.state.location.pathname).toBe("/local/recent-1");
    });
    harness.advanceShiftGuardClock();
    await hoverAndClickRowSnoozeFirstPreset(screen.container, "刚完成最近一", "active");
    await vi.waitFor(() => {
      expect(harness.snoozeCalls).toEqual(["recent-1"]);
      expect(harness.router.state.location.pathname).toBe("/local/recent-2");
    });
    const recent1Key = scopedThreadKey(scopeThreadRef(ENV_ID, ThreadId.make("recent-1")));
    expect(isThreadStickyInWorking(recent1Key, recent1Key)).toBe(false);
    expect(isThreadHeldCompletedUnread(recent1Key, "run-recent-1")).toBe(false);
  });

  it("favorite folder supports real keyboard jump/traversal across projects and stays inside the folder when clicking Settle", async () => {
    setLocale(DEFAULT_LOCALE);
    using stack = new DisposableStack();

    const outsideRecent = makeBaseThread("outside-1", "外部最近对话", {
      projectId: PROJ_A,
      updatedAt: T_COMPLETED,
    });
    const fav1 = makeBaseThread("fav-1", "收藏一", { projectId: PROJ_A, updatedAt: T_PRIOR_2 });
    const fav2 = makeBaseThread("fav-2", "收藏二", { projectId: PROJ_B, updatedAt: T_PRIOR_1 });

    // Even when main sidebar had a single-project scope (PROJ_A), favorite folder must navigate
    // cleanly to fav-2 (PROJ_B) via both keyboard shortcuts and Settle click.
    const harness = createDepartureHarness("/local/fav-1", [outsideRecent, fav1, fav2], stack, {
      sidebarProjectScopeKeys: ["local:proj-a"],
    });
    const folder = createThreadFavoriteFolder({ name: "常用收藏" });
    toggleThreadInFavoriteFolder(folder.id, {
      environmentId: ENV_ID,
      threadId: ThreadId.make("fav-1"),
      titleSnapshot: "收藏一",
    });
    toggleThreadInFavoriteFolder(folder.id, {
      environmentId: ENV_ID,
      threadId: ThreadId.make("fav-2"),
      titleSnapshot: "收藏二",
    });
    setActiveFavoriteFolderId(folder.id);

    await using screen = await render(<RouterProvider router={harness.router} />, {
      router: false,
    });
    await expect.element(page.getByText("收藏一").first()).toBeVisible();

    const mod = isMacPlatform(navigator.platform) ? "Meta" : "Control";
    // Real keyboard jump Mod+2 -> lands on fav-2 (cross-project favorite), not outside-1.
    await userEvent.keyboard(`{${mod}>}2{/${mod}}`);
    await vi.waitFor(() => {
      expect(harness.router.state.location.pathname).toBe("/local/fav-2");
    });

    // Real keyboard traversal Mod+Shift+[ (thread.previous) -> returns to fav-1.
    await userEvent.keyboard(`{${mod}>}{Shift>}{BracketLeft}{/Shift}{/${mod}}`);
    await vi.waitFor(() => {
      expect(harness.router.state.location.pathname).toBe("/local/fav-1");
    });

    // Real Settle button click inside favorite folder -> advances to fav-2.
    await hoverAndClickRowSettle(screen.container, "收藏一");
    await vi.waitFor(() => {
      expect(harness.settleCalls).toEqual(["fav-1"]);
      expect(harness.router.state.location.pathname).toBe("/local/fav-2");
    });
  });

  it("dragging a completed Recent[0] card onto Settled advances to Recent[1] and clears sticky/held-completed state", async () => {
    setLocale(DEFAULT_LOCALE);
    using stack = new DisposableStack();

    const recent1Running = makeRunningThread("recent-1", "拖拽收尾会话");
    const recent2 = makeBaseThread("recent-2", "拖拽后目标会话", { updatedAt: T_PRIOR_2 });
    const existingSettled = makeBaseThread("settled-0", "已收尾旧会话", {
      settled: true,
      updatedAt: T_PRIOR_1,
    });

    const harness = createDepartureHarness(
      "/local/recent-1",
      [recent1Running, recent2, existingSettled],
      stack,
    );
    await using screen = await render(<RouterProvider router={harness.router} />, {
      router: false,
    });
    await expect.element(page.getByText("拖拽收尾会话").first()).toBeVisible();

    const recent1Done = makeCompletedThread("recent-1", "拖拽收尾会话", { alreadyRead: true });
    harness.publishThreads([recent1Done, recent2, existingSettled]);
    await expect.element(page.getByText("已完成")).toBeVisible();

    const recent1Key = scopedThreadKey(scopeThreadRef(ENV_ID, ThreadId.make("recent-1")));
    expect(isThreadStickyInWorking(recent1Key, recent1Key)).toBe(true);

    // Expand Settled shelf so the drop target area below Settled header has concrete height.
    const settledToggle = screen.container.querySelector<HTMLButtonElement>(
      '[data-testid="sidebar-settled-shelf-toggle"]',
    );
    expect(settledToggle).not.toBeNull();
    await userEvent.click(settledToggle!);
    await expect.element(page.getByText("已收尾旧会话")).toBeVisible();

    const activeRow = screen.container.querySelector<HTMLElement>(
      'li[data-sidebar-section="active"][data-thread-item="local:recent-1"]',
    );
    const settledRow = screen.container.querySelector<HTMLElement>(
      'li[data-sidebar-section="settled"][data-thread-item="local:settled-0"]',
    );
    expect(activeRow).not.toBeNull();
    expect(settledRow).not.toBeNull();
    harness.advanceShiftGuardClock();

    const fromRect = activeRow!.getBoundingClientRect();
    const startX = fromRect.left + fromRect.width / 2;
    const startY = fromRect.top + fromRect.height / 2;
    const doc = activeRow!.ownerDocument;

    await act(async () => {
      activeRow!.dispatchEvent(
        new PointerEvent("pointerdown", {
          bubbles: true,
          cancelable: true,
          isPrimary: true,
          button: 0,
          buttons: 1,
          pointerId: 1,
          pointerType: "mouse",
          clientX: startX,
          clientY: startY,
        }),
      );
    });
    await act(async () => {
      doc.dispatchEvent(
        new PointerEvent("pointermove", {
          bubbles: true,
          cancelable: true,
          isPrimary: true,
          button: 0,
          buttons: 1,
          pointerId: 1,
          pointerType: "mouse",
          clientX: startX,
          clientY: startY + 12,
        }),
      );
    });
    await expect.element(page.elementLocator(activeRow!)).toHaveAttribute("data-t3m-dragging", "1");

    const toRect = settledRow!.getBoundingClientRect();
    const endX = toRect.left + toRect.width / 2;
    const endY = toRect.top + toRect.height / 2;
    await act(async () => {
      doc.dispatchEvent(
        new PointerEvent("pointermove", {
          bubbles: true,
          cancelable: true,
          isPrimary: true,
          button: 0,
          buttons: 1,
          pointerId: 1,
          pointerType: "mouse",
          clientX: endX,
          clientY: endY,
        }),
      );
    });
    await vi.waitFor(() => {
      expect(activeRow!.querySelector('[role="status"]')).not.toBeNull();
    });
    await act(async () => {
      doc.dispatchEvent(
        new PointerEvent("pointerup", {
          bubbles: true,
          cancelable: true,
          isPrimary: true,
          button: 0,
          buttons: 0,
          pointerId: 1,
          pointerType: "mouse",
          clientX: endX,
          clientY: endY,
        }),
      );
    });

    await vi.waitFor(() => {
      expect(harness.settleCalls).toEqual(["recent-1"]);
      expect(harness.router.state.location.pathname).toBe("/local/recent-2");
    });
    expect(isThreadStickyInWorking(recent1Key, recent1Key)).toBe(false);
    expect(isThreadHeldCompletedUnread(recent1Key, "run-recent-1")).toBe(false);
  });

  it("clicking Settle on a parent row advances away when currently viewing its delegated subagent child", async () => {
    setLocale(DEFAULT_LOCALE);
    using stack = new DisposableStack();

    const parent = makeBaseThread("parent-1", "父对话", { updatedAt: T_PRIOR_3 });
    const child = makeBaseThread("child-1", "子代理对话", {
      updatedAt: T_PRIOR_3,
      parentThreadId: ThreadId.make("parent-1"),
    });
    const nextRecent = makeBaseThread("recent-next", "下一条最近对话", { updatedAt: T_PRIOR_2 });

    const delegated = new Set<string>([
      scopedThreadKey(scopeThreadRef(ENV_ID, ThreadId.make("child-1"))),
    ]);
    const harness = createDepartureHarness("/local/child-1", [parent, child, nextRecent], stack, {
      delegatedUnderParent: delegated,
    });

    await using screen = await render(<RouterProvider router={harness.router} />, {
      router: false,
    });
    await expect.element(page.getByText("父对话").first()).toBeVisible();

    await hoverAndClickRowSettle(screen.container, "父对话", "active");
    await vi.waitFor(() => {
      expect(harness.settleCalls).toEqual(["parent-1"]);
      expect(harness.router.state.location.pathname).toBe("/local/recent-next");
    });
  });

  it("respects preserveVisibleScrollForKey (zero jump when already visible) and noAutoLocate lock in useActiveRowReveal", async () => {
    using stack = new DisposableStack();
    setSidebarNoAutoLocate(false);
    stack.defer(() => setSidebarNoAutoLocate(false));

    const ROW_H = 24;
    function TestRevealList(props: {
      readonly reveal: SidebarRouteReveal;
      readonly activeKey: string;
    }) {
      const revealActiveRow = useActiveRowReveal(props.reveal, props.activeKey);
      return (
        <ul style={{ height: ROW_H * 5, overflowY: "auto", margin: 0, padding: 0 }}>
          {Array.from({ length: 40 }, (_, i) => {
            const key = `t-${i}`;
            return (
              <li
                key={key}
                ref={key === props.activeKey ? (el) => revealActiveRow(el, key) : undefined}
                style={{ height: ROW_H, listStyle: "none" }}
              >
                {key}
              </li>
            );
          })}
        </ul>
      );
    }

    const reveal1: SidebarRouteReveal = {
      observedKey: "t-0",
      pendingKey: null,
      preserveVisibleScrollForKey: "t-1",
    };
    await using screen1 = await render(<TestRevealList reveal={reveal1} activeKey="t-0" />, {
      router: false,
    });
    using scrollSpy = vi.spyOn(Element.prototype, "scrollIntoView");
    await screen1.rerender(<TestRevealList reveal={reveal1} activeKey="t-1" />);
    await vi.waitFor(() => expect(reveal1.pendingKey).toBeNull());
    expect(scrollSpy).not.toHaveBeenCalled();

    setSidebarNoAutoLocate(true);
    const reveal2: SidebarRouteReveal = { observedKey: "t-0", pendingKey: null };
    await using screen2 = await render(<TestRevealList reveal={reveal2} activeKey="t-0" />, {
      router: false,
    });
    scrollSpy.mockClear();
    await screen2.rerender(<TestRevealList reveal={reveal2} activeKey="t-35" />);
    await vi.waitFor(() => expect(reveal2.pendingKey).toBeNull());
    expect(scrollSpy).not.toHaveBeenCalled();
  });
});
