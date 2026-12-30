import "../../index.css";
import "./t3mSidebarBands.css";

import { DndContext } from "@dnd-kit/core";
import { SortableContext, verticalListSortingStrategy } from "@dnd-kit/sortable";
import type {
  EnvironmentThreadShell,
  ThreadStructureVisibleTurnItem,
} from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";
import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { AssistantTimelineRow } from "../../components/chat/TimelineAssistantRows";
import { ScrollToEndButton } from "../../components/chat/TimelineOverlays";
import {
  TimelineRowActivityCtx,
  TimelineRowCtx,
  type TimelineRow,
  type TimelineRowActivityState,
  type TimelineRowSharedState,
} from "../../components/chat/timelineRowContext";
import { TooltipProvider } from "../../components/ui/tooltip";
import {
  resolveHeaderAssistantMessages,
  selectAssistantCollapseTargets,
} from "../chat/responseCollapse.logic";
import { T3mAllProjectsPinnedHeader, T3mWorkingBandHeader } from "./T3mAllProjectsWorkbench";
import { sidebarMarkerId } from "./T3mSidebar.logic";
import {
  expandAllAssistantResponses,
  setPinnedSectionCollapsed,
  usePinnedSectionCollapsed,
} from "./t3mSidebarUiState";

function withPinnedExpanded(): Disposable {
  setPinnedSectionCollapsed(false, "all");
  return {
    [Symbol.dispose]() {
      setPinnedSectionCollapsed(false, "all");
    },
  };
}

function withRootTheme(dark: boolean): Disposable {
  const hadDark = document.documentElement.classList.contains("dark");
  document.documentElement.classList.toggle("dark", dark);
  return {
    [Symbol.dispose]() {
      document.documentElement.classList.toggle("dark", hadDark);
    },
  };
}

function withCleanCollapseState(threadKey: string): Disposable {
  expandAllAssistantResponses(threadKey);
  return {
    [Symbol.dispose]() {
      expandAllAssistantResponses(threadKey);
    },
  };
}

describe("T3M Sidebar Palette B bands & tree connectors (dark + light)", () => {
  it("renders distinct mint/cobalt bands, auto-hides 最近 when bands vanish, and toggles working shelf", async () => {
    await page.viewport(1280, 800);
    const toggleSpy = vi.fn();

    function BandHarness({ showTopBands }: { showTopBands: boolean }) {
      const [expanded, setExpanded] = useState(true);
      const pinnedCollapsed = usePinnedSectionCollapsed("all");
      const markerIds = [sidebarMarkerId("working-header")];
      const fakePinnedThread = {
        environmentId: EnvironmentId.make("env-test"),
        id: ThreadId.make("thread-pinned-1"),
        pinnedAt: "2026-12-30T06:00:00.000Z",
        latestRun: { status: "completed", completedAt: "2026-12-30T06:00:00.000Z" },
        runtime: null,
        lastVisitedAt: "2026-12-30T06:05:00.000Z",
      } as unknown as EnvironmentThreadShell;

      return (
        <aside className="bg-sidebar text-sidebar-foreground w-[280px] p-2">
          <DndContext>
            <SortableContext items={markerIds} strategy={verticalListSortingStrategy}>
              <ul className="flex flex-col gap-px">
                {showTopBands ? (
                  <>
                    <T3mWorkingBandHeader
                      label="工作中"
                      count={1}
                      expanded={expanded}
                      onToggle={() => {
                        setExpanded((prev) => !prev);
                        toggleSpy();
                      }}
                    />
                    {expanded ? (
                      <li
                        data-testid="working-row"
                        data-t3m-band="working"
                        data-t3m-tree-child="1"
                        data-t3m-tree-last="1"
                        data-t3m-band-end="1"
                        className="list-none py-1.5"
                      >
                        <div className="flex items-center justify-between gap-2 px-1">
                          <span>GCP 节点迁移</span>
                          <span data-t3m-el="done-pill" data-testid="sidebar-working-done-pill">
                            已完成
                          </span>
                        </div>
                      </li>
                    ) : null}
                    <T3mAllProjectsPinnedHeader
                      pinnedThreads={[fakePinnedThread]}
                      routeRowThreadKey={null}
                      scopeMode="all"
                    />
                    {!pinnedCollapsed ? (
                      <li
                        data-testid="pinned-row"
                        data-t3m-band="pinned"
                        data-t3m-tree-child="1"
                        data-t3m-tree-last="1"
                        data-t3m-band-end="1"
                        className="list-none py-1.5"
                      >
                        <span>置顶会话</span>
                      </li>
                    ) : null}
                  </>
                ) : null}
                <li data-testid="recent-sep" data-t3m-recent-sep="1" className="list-none">
                  <div data-t3m-el="recent-sep">最近</div>
                </li>
                <li data-testid="regular-row" className="list-none py-1.5">
                  <span>普通会话</span>
                </li>
              </ul>
            </SortableContext>
          </DndContext>
        </aside>
      );
    }

    for (const dark of [true, false]) {
      using _theme = withRootTheme(dark);
      using _pinned = withPinnedExpanded();
      await using screen = await render(<BandHarness showTopBands />);

      const workingRow = screen.container.querySelector<HTMLElement>(
        '[data-testid="working-row"]',
      )!;
      const pinnedRow = screen.container.querySelector<HTMLElement>('[data-testid="pinned-row"]')!;
      const regularRow = screen.container.querySelector<HTMLElement>(
        '[data-testid="regular-row"]',
      )!;
      const recentSep = screen.container.querySelector<HTMLElement>('[data-testid="recent-sep"]')!;
      const donePill = screen.container.querySelector<HTMLElement>(
        '[data-testid="sidebar-working-done-pill"]',
      )!;

      const workStyle = getComputedStyle(workingRow);
      const pinStyle = getComputedStyle(pinnedRow);
      const regStyle = getComputedStyle(regularRow);
      const pillStyle = getComputedStyle(donePill);

      expect(workStyle.backgroundColor).not.toBe(regStyle.backgroundColor);
      expect(pinStyle.backgroundColor).not.toBe(regStyle.backgroundColor);
      expect(workStyle.backgroundColor).not.toBe(pinStyle.backgroundColor);
      expect(workStyle.boxShadow).toContain("inset");
      expect(pinStyle.boxShadow).toContain("inset");
      expect(getComputedStyle(recentSep).display).toBe("block");
      expect(donePill.getBoundingClientRect().width).toBeGreaterThan(20);
      expect(pillStyle.backgroundColor).not.toBe("rgba(0, 0, 0, 0)");

      // Real user click collapses working shelf header & real pinned band header
      const headerBtn = screen.container.querySelector<HTMLButtonElement>(
        '[data-testid="sidebar-working-shelf-toggle"]',
      )!;
      await userEvent.click(headerBtn);
      expect(headerBtn.getAttribute("aria-expanded")).toBe("false");
      expect(screen.container.querySelector('[data-testid="working-row"]')).toBeNull();

      const pinnedHeaderBtn = screen.container.querySelector<HTMLButtonElement>(
        '[data-sidebar-row="sec:pinned"]',
      )!;
      await userEvent.click(pinnedHeaderBtn);
      expect(pinnedHeaderBtn.getAttribute("aria-expanded")).toBe("false");
      expect(screen.container.querySelector('[data-testid="pinned-row"]')).toBeNull();

      // When all top bands vanish, 最近 separator hides automatically
      await screen.rerender(<BandHarness showTopBands={false} />);
      const hiddenRecent = screen.container.querySelector<HTMLElement>(
        '[data-testid="recent-sep"]',
      )!;
      expect(getComputedStyle(hiddenRecent).display).toBe("none");
    }

    expect(toggleSpy).toHaveBeenCalledTimes(2);
  });
});

describe("Assistant reply collapse buttons & bottom quick-bar collapse-all", () => {
  it("eliminates duplicate stacked 收起回答 buttons and enables bottom quick-bar collapse/expand all", async () => {
    await page.viewport(1280, 800);
    const envId = EnvironmentId.make("env-test");
    const threadId = ThreadId.make("thread-collapse-test");
    const collapseThreadKey = `${envId}:${threadId}`;
    using _collapseCleanup = withCleanCollapseState(collapseThreadKey);

    const shortId = MessageId.make("asst-short");
    const longId = MessageId.make("asst-long");
    const longText = [
      "这次我把 12 月推特上三份高赞外文实测原图全部核验了一遍。",
      "",
      "一、第一梯队：最稳、几乎无跑路风险",
      "1. CoinCards — 老牌合规礼品卡通道，支持多币种。",
      "2. Cake Pay — 钱包原生集成，到账稳定且费率透明。",
      "3. Bitrefill — 覆盖面最广，客服响应速度在同类里最好。",
    ].join("\n");

    const shortRow: Extract<TimelineRow, { kind: "message" }> = {
      id: "row-short",
      kind: "message",
      createdAt: "2026-12-30T07:00:00.000Z",
      message: {
        id: shortId,
        role: "assistant",
        text: "正在解析 12 月推特上三份高赞实测清单的原图…",
        createdAt: "2026-12-30T07:00:00.000Z",
        updatedAt: "2026-12-30T07:00:05.000Z",
        streaming: false,
        runId: null,
      },
      showAssistantMeta: false,
      assistantMetaBelow: false,
      showAssistantCopyButton: false,
      assistantCopyStreaming: false,
    };

    const longRow: Extract<TimelineRow, { kind: "message" }> = {
      id: "row-long",
      kind: "message",
      createdAt: "2026-12-30T07:01:00.000Z",
      message: {
        id: longId,
        role: "assistant",
        text: longText,
        createdAt: "2026-12-30T07:01:00.000Z",
        updatedAt: "2026-12-30T07:03:24.000Z",
        streaming: false,
        runId: null,
      },
      showAssistantMeta: true,
      assistantMetaBelow: false,
      showAssistantCopyButton: true,
      assistantCopyStreaming: false,
    };

    const sharedState: TimelineRowSharedState = {
      pendingApprovals: new Map(),
      respondingRequestIds: [],
      canOperateThread: true,
      onRespondToApproval: undefined,
      onCiteAssistantText: undefined,
      onAskAssistantTextInSideChat: undefined,
      citationRequest: null,
      onReplyToResponse: undefined,
      listRef: { current: null },
      timestampFormat: "24-hour",
      routeThreadKey: collapseThreadKey,
      threadRef: { environmentId: envId, threadId },
      readAloudEnabled: false,
      markdownCwd: undefined,
      resolvedTheme: "dark",
      workspaceRoot: undefined,
      skills: [],
      runs: [],
      activeThreadEnvironmentId: envId,
      onRevertToTurnCount: vi.fn(),
      onUseArtifactTemplate: vi.fn(),
      onSendAppMessage: undefined,
      onAppFullscreenChange: vi.fn(),
      onRunShellCommand: undefined,
      findActive: false,
      onImageExpand: vi.fn(),
      onOpenToolDiff: undefined,
      renderHtmlRender: undefined,
      turnItemSource: undefined,
      onOpenThread: vi.fn(),
      workflowOpening: null,
      onForkFromRun: undefined,
      onToggleTurnFold: vi.fn(),
      onToggleAttemptFold: vi.fn(),
      onFileOpen: vi.fn(),
      onFileDownload: vi.fn(),
      openPullRequest: vi.fn(),
      onToggleWorkGroup: vi.fn(),
      onToggleWorkEntry: vi.fn(),
      onCancelWorktreeSetup: null,
      retryableWorkspacePreparationRunIds: new Set(),
      onRetryWorkspacePreparation: null,
      onWorktreeSetupWorkLocally: null,
      onOpenWorktreeSetupTerminal: null,
      workGroupViewState: { scrollPositions: new Map(), expandedEntries: new Set() },
    };

    const activityState: TimelineRowActivityState = {
      isWorking: false,
      isCompacting: false,
      isRevertingCheckpoint: false,
      awaitingUser: false,
      isPreparingWorktree: false,
      providerStartingLabel: null,
      providerStarting: null,
      latestRunId: null,
      backgroundWorktreeSetup: null,
      liveAnswerPreview: null,
    };

    // Drive the exact ChatView selector pipeline (quiet turn items -> headerAssistantMessages)
    const serverQuietRows = [
      {
        item: {
          type: "user_message",
          messageId: "u-1",
          startedAt: DateTime.makeUnsafe("2026-12-30T06:59:00.000Z"),
        },
      },
      {
        item: {
          type: "assistant_message",
          messageId: shortId,
          startedAt: DateTime.makeUnsafe("2026-12-30T07:00:00.000Z"),
          completedAt: DateTime.makeUnsafe("2026-12-30T07:00:05.000Z"),
          streaming: false,
        },
      },
      {
        item: {
          type: "assistant_message",
          messageId: longId,
          startedAt: DateTime.makeUnsafe("2026-12-30T07:01:00.000Z"),
          completedAt: DateTime.makeUnsafe("2026-12-30T07:03:24.000Z"),
          streaming: false,
        },
      },
    ] as unknown as ReadonlyArray<ThreadStructureVisibleTurnItem>;

    const assistantMessages = resolveHeaderAssistantMessages({
      isServerThread: true,
      isWorking: false,
      serverTargets: selectAssistantCollapseTargets(serverQuietRows),
      timelineEntries: [],
    });
    expect(assistantMessages).toHaveLength(2);

    await using screen = await render(
      <TooltipProvider>
        <TimelineRowCtx value={sharedState}>
          <TimelineRowActivityCtx value={activityState}>
            <div className="relative min-h-[520px] pb-20">
              <div data-testid="short-wrapper">
                <AssistantTimelineRow row={shortRow} />
              </div>
              <div data-testid="long-wrapper">
                <AssistantTimelineRow row={longRow} />
              </div>
              <ScrollToEndButton
                bottom={8}
                summary={null}
                isAtEnd
                collapseThreadKey={collapseThreadKey}
                assistantMessages={assistantMessages}
                onScrollToEnd={vi.fn()}
              />
            </div>
          </TimelineRowActivityCtx>
        </TimelineRowCtx>
      </TooltipProvider>,
    );

    // 1. Short intermediate commentary must render ZERO 收起回答 buttons (no top, no orphan bottom)
    const shortWrapper = screen.container.querySelector<HTMLElement>(
      '[data-testid="short-wrapper"]',
    )!;
    expect(shortWrapper.querySelectorAll("button").length).toBe(0);

    // 2. Long final reply renders exactly 1 top toggle + 1 inline bottom meta toggle
    const longWrapper = screen.container.querySelector<HTMLElement>(
      '[data-testid="long-wrapper"]',
    )!;
    expect(longWrapper.querySelectorAll('[data-assistant-collapse-top="true"]').length).toBe(1);
    expect(longWrapper.querySelectorAll('[data-assistant-collapse-meta="true"]').length).toBe(1);

    // 3. Expand bottom quick-bar tools capsule & verify collapse-all button is ENABLED
    const expandToolsBtn = screen.container.querySelector<HTMLButtonElement>(
      '[data-bottom-tools-capsule="collapsed"]',
    )!;
    await userEvent.click(expandToolsBtn);

    const collapseAllBtn = screen.container.querySelector<HTMLButtonElement>(
      '[data-collapse-all-responses="true"]',
    )!;
    expect(collapseAllBtn.disabled).toBe(false);
    expect(collapseAllBtn.getAttribute("aria-pressed")).toBe("false");

    // 4. Click collapse-all -> both replies collapse and long reply does NOT duplicate 展开回答 in inline meta
    await userEvent.click(collapseAllBtn);
    expect(collapseAllBtn.getAttribute("aria-pressed")).toBe("true");
    expect(shortWrapper.textContent).toContain("展开回答");
    expect(longWrapper.textContent).toContain("展开回答");
    expect(longWrapper.querySelectorAll('[data-assistant-collapse-top="true"]').length).toBe(0);
    expect(longWrapper.querySelectorAll('[data-assistant-collapse-meta="true"]').length).toBe(0);

    // 5. Click collapse-all again -> both replies expand back cleanly
    await userEvent.click(collapseAllBtn);
    expect(collapseAllBtn.getAttribute("aria-pressed")).toBe("false");
    expect(shortWrapper.querySelectorAll("button").length).toBe(0);
    expect(longWrapper.querySelectorAll('[data-assistant-collapse-top="true"]').length).toBe(1);
    expect(longWrapper.querySelectorAll('[data-assistant-collapse-meta="true"]').length).toBe(1);
  });
});
