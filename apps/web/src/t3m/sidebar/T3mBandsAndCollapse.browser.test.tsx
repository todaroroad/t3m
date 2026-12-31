import "../../index.css";
import "./t3mSidebarBands.css";

import { DndContext } from "@dnd-kit/core";
import { SortableContext, verticalListSortingStrategy } from "@dnd-kit/sortable";
import type {
  EnvironmentThreadShell,
  ThreadStructureVisibleTurnItem,
} from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, MessageId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";
import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { deriveMessagesTimelineRows } from "../../components/chat/MessagesTimeline.logic";
import {
  AssistantTimelineRow,
  HtmlRenderTimelineRow,
} from "../../components/chat/TimelineAssistantRows";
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
      expect(workStyle.boxShadow).toBe("none");
      expect(pinStyle.boxShadow).toBe("none");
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

describe("Unified turn collapse (cards + text), same-spot toggle, center scroll, and collapse-all", () => {
  it("folds HTML cards together with text replies, locks toggle in same spot, centers viewport on collapse & start-of-turn on expand, and clamps last message naturally", async () => {
    await page.viewport(1280, 800);
    const envId = EnvironmentId.make("env-test");
    const threadId = ThreadId.make("thread-collapse-test");
    const collapseThreadKey = `${envId}:${threadId}`;
    using _collapseCleanup = withCleanCollapseState(collapseThreadKey);

    const shortId = MessageId.make("asst-short");
    const longId = MessageId.make("asst-long");
    const lastId = MessageId.make("asst-last");
    const longText = [
      "这次我把 12 月推特上三份高赞外文实测原图全部核验了一遍，并整理出完整对比结论。",
      "",
      ...Array.from(
        { length: 24 },
        (_, idx) =>
          `${idx + 1}. 核验条目 #${idx + 1} — 费率透明、通道稳定，适合高频调用与长期归档追踪。`,
      ),
    ].join("\n");

    const htmlRow: Extract<TimelineRow, { kind: "html-render" }> = {
      id: "html-1",
      kind: "html-render",
      createdAt: "2026-12-30T07:00:50.000Z",
      htmlRender: { attachmentId: "att-1", title: "左侧导航栏 3 套方案对比", height: 380 },
      collapseGroupId: longId,
      collapseStandalone: false,
      collapseStreaming: false,
    };

    const shortRow: Extract<TimelineRow, { kind: "message" }> = {
      id: "row-short",
      kind: "message",
      createdAt: "2026-12-30T07:00:55.000Z",
      message: {
        id: shortId,
        role: "assistant",
        text: "正在解析 12 月推特上三份高赞实测清单的原图…",
        createdAt: "2026-12-30T07:00:55.000Z",
        updatedAt: "2026-12-30T07:00:56.000Z",
        streaming: false,
        runId: null,
      },
      showAssistantMeta: false,
      assistantMetaBelow: false,
      showAssistantCopyButton: false,
      assistantCopyStreaming: false,
      collapseGroupId: longId,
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
      collapseGroupId: longId,
      hasCollapseCompanionCards: true,
    };

    const lastRow: Extract<TimelineRow, { kind: "message" }> = {
      id: "row-last",
      kind: "message",
      createdAt: "2026-12-30T07:10:00.000Z",
      message: {
        id: lastId,
        role: "assistant",
        text: "这是会话末尾最后一段较长总结。\n\n".repeat(12),
        createdAt: "2026-12-30T07:10:00.000Z",
        updatedAt: "2026-12-30T07:10:15.000Z",
        streaming: false,
        runId: null,
      },
      showAssistantMeta: true,
      assistantMetaBelow: false,
      showAssistantCopyButton: true,
      assistantCopyStreaming: false,
      collapseGroupId: lastId,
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
      renderHtmlRender: (row) => (
        <div
          data-testid="mock-html-frame"
          style={{ height: 380, background: "rgba(59,130,246,0.12)", borderRadius: 12 }}
        >
          {row.htmlRender.title}
        </div>
      ),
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
          messageId: longId,
          runId: "run-1",
          startedAt: DateTime.makeUnsafe("2026-12-30T07:01:00.000Z"),
          completedAt: DateTime.makeUnsafe("2026-12-30T07:03:24.000Z"),
          streaming: false,
        },
      },
      {
        item: {
          type: "assistant_message",
          messageId: lastId,
          runId: "run-2",
          startedAt: DateTime.makeUnsafe("2026-12-30T07:10:00.000Z"),
          completedAt: DateTime.makeUnsafe("2026-12-30T07:10:15.000Z"),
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
            <div className="relative">
              <div
                data-testid="timeline-scroller"
                style={{ height: 480, overflowY: "auto", padding: "0 16px" }}
              >
                <div style={{ height: 900 }}>历史消息占位</div>
                <div data-testid="turn-1">
                  <HtmlRenderTimelineRow row={htmlRow} />
                  <div data-testid="short-wrapper">
                    <AssistantTimelineRow row={shortRow} />
                  </div>
                  <div data-testid="long-wrapper">
                    <AssistantTimelineRow row={longRow} />
                  </div>
                </div>
                <div style={{ height: 900 }}>后续消息占位</div>
                <div data-testid="turn-last">
                  <AssistantTimelineRow row={lastRow} />
                </div>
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

    const scroller = screen.container.querySelector<HTMLElement>(
      '[data-testid="timeline-scroller"]',
    )!;
    const turn1 = screen.container.querySelector<HTMLElement>('[data-testid="turn-1"]')!;
    const turnLast = screen.container.querySelector<HTMLElement>('[data-testid="turn-last"]')!;

    // 1. ZERO top collapse buttons anywhere; EXACTLY ONE meta toggle button in Turn 1
    expect(screen.container.querySelectorAll('[data-assistant-collapse-top="true"]').length).toBe(
      0,
    );
    const metaBtnBefore = turn1.querySelector<HTMLButtonElement>(
      '[data-assistant-collapse-meta="true"]',
    );
    expect(metaBtnBefore).toBeInstanceOf(HTMLButtonElement);
    expect(metaBtnBefore!.textContent).toContain("收起回答");
    expect(turn1.querySelector('[data-testid="mock-html-frame"]')).toBeInstanceOf(HTMLElement);
    const xBefore = metaBtnBefore!.getBoundingClientRect().left;

    // 2. Scroll down near bottom of Turn 1 and click 收起回答
    scroller.scrollTop = 1450;
    await userEvent.click(metaBtnBefore!);

    // HTML card + intermediate message + final reply ALL collapse together; toggle stays in exact same X spot
    await vi.waitFor(() => {
      expect(turn1.querySelector('[data-testid="mock-html-frame"]')).toBeNull();
      expect(turn1.querySelector('[data-card-collapsed-preview="html-render"]')).toBeInstanceOf(
        HTMLElement,
      );
      const collapsedPreview = turn1.querySelector<HTMLElement>(
        '[data-assistant-collapsed-preview="true"]',
      );
      expect(collapsedPreview).toBeInstanceOf(HTMLElement);
      expect(collapsedPreview!.textContent).not.toContain("展开回答");

      const metaBtnCollapsed = turn1.querySelector<HTMLButtonElement>(
        '[data-assistant-collapse-meta="true"]',
      );
      expect(metaBtnCollapsed).toBeInstanceOf(HTMLButtonElement);
      expect(metaBtnCollapsed!.textContent).toContain("展开回答");
      expect(
        Math.abs(metaBtnCollapsed!.getBoundingClientRect().left - xBefore),
      ).toBeLessThanOrEqual(1.5);

      // Collapsed turn midpoint lands at viewport vertical center (50%)
      const sRect = scroller.getBoundingClientRect();
      const tRect = turn1.getBoundingClientRect();
      const midOffset = (tRect.top + tRect.bottom) / 2 - sRect.top;
      expect(Math.abs(midOffset - sRect.height / 2)).toBeLessThanOrEqual(16);
    });

    // 3. Click the SAME button (展开回答) -> HTML card & text both expand, and START edge lands at viewport center (50%)
    const metaBtnCollapsed = turn1.querySelector<HTMLButtonElement>(
      '[data-assistant-collapse-meta="true"]',
    )!;
    await userEvent.click(metaBtnCollapsed);

    await vi.waitFor(() => {
      expect(turn1.querySelector('[data-testid="mock-html-frame"]')).toBeInstanceOf(HTMLElement);
      const metaBtnExpanded = turn1.querySelector<HTMLButtonElement>(
        '[data-assistant-collapse-meta="true"]',
      );
      expect(metaBtnExpanded).toBeInstanceOf(HTMLButtonElement);
      expect(metaBtnExpanded!.textContent).toContain("收起回答");

      // START (top edge) of Turn 1 lands at viewport vertical center (50%) — NOT the middle of the long turn
      const sRect = scroller.getBoundingClientRect();
      const tRect = turn1.getBoundingClientRect();
      const startOffset = tRect.top - sRect.top;
      expect(Math.abs(startOffset - sRect.height / 2)).toBeLessThanOrEqual(16);
    });

    // 4. Collapse very last message at bottom -> clamps naturally to maxScrollTop (Option 1)
    scroller.scrollTop = scroller.scrollHeight - scroller.clientHeight;
    const lastMetaBtn = turnLast.querySelector<HTMLButtonElement>(
      '[data-assistant-collapse-meta="true"]',
    )!;
    await userEvent.click(lastMetaBtn);
    await vi.waitFor(() => {
      expect(turnLast.querySelector('[data-assistant-collapsed-preview="true"]')).toBeInstanceOf(
        HTMLElement,
      );
      const maxScrollTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
      expect(Math.abs(scroller.scrollTop - maxScrollTop)).toBeLessThanOrEqual(2);
    });

    // Expand last turn back before testing bottom quick-bar collapse-all
    await userEvent.click(
      turnLast.querySelector<HTMLButtonElement>('[data-assistant-collapse-meta="true"]')!,
    );
    await vi.waitFor(() => {
      expect(turnLast.querySelector('[data-assistant-collapsed-preview="true"]')).toBeNull();
    });

    // 5. Bottom quick-bar collapse-all (><) collapses BOTH turns + HTML card and expands all cleanly
    const expandToolsBtn = screen.container.querySelector<HTMLButtonElement>(
      '[data-bottom-tools-capsule="collapsed"]',
    )!;
    await userEvent.click(expandToolsBtn);

    const collapseAllBtn = screen.container.querySelector<HTMLButtonElement>(
      '[data-collapse-all-responses="true"]',
    )!;
    expect(collapseAllBtn.disabled).toBe(false);
    expect(collapseAllBtn.getAttribute("aria-pressed")).toBe("false");

    await userEvent.click(collapseAllBtn);
    expect(collapseAllBtn.getAttribute("aria-pressed")).toBe("true");
    expect(turn1.querySelector('[data-card-collapsed-preview="html-render"]')).toBeInstanceOf(
      HTMLElement,
    );
    expect(turn1.querySelector('[data-assistant-collapse-meta="true"]')?.textContent).toContain(
      "展开回答",
    );
    expect(turnLast.querySelector('[data-assistant-collapse-meta="true"]')?.textContent).toContain(
      "展开回答",
    );

    await userEvent.click(collapseAllBtn);
    expect(collapseAllBtn.getAttribute("aria-pressed")).toBe("false");
    expect(turn1.querySelector('[data-testid="mock-html-frame"]')).toBeInstanceOf(HTMLElement);
    expect(turn1.querySelector('[data-assistant-collapse-meta="true"]')?.textContent).toContain(
      "收起回答",
    );
  });

  it("renders only one bottom Collapse/Expand button across multi-run background-wakeup replies between two user messages", async () => {
    const envId = EnvironmentId.make("local");
    const threadId = ThreadId.make("thread-multi-run-collapse");
    const collapseThreadKey = `${envId}:${threadId}`;
    expandAllAssistantResponses(collapseThreadKey);

    const run60 = RunId.make("run-60");
    const run61 = RunId.make("run-61");
    const run62 = RunId.make("run-62");

    const entries: Parameters<typeof deriveMessagesTimelineRows>[0]["timelineEntries"] = [
      {
        id: "user-1",
        kind: "message",
        createdAt: "2026-12-31T02:29:00.000Z",
        message: {
          id: MessageId.make("u-1"),
          role: "user",
          text: "去掉这个条",
          createdAt: "2026-12-31T02:29:00.000Z",
          updatedAt: "2026-12-31T02:29:00.000Z",
          streaming: false,
          runId: run60,
        },
      },
      {
        id: "asst-1030",
        kind: "message",
        createdAt: "2026-12-31T02:30:00.000Z",
        message: {
          id: MessageId.make("m-1030"),
          role: "assistant",
          text: "类型检查、170/170 单测以及真实 Chromium 浏览器测试均已通过，正在等待全量构建完成。",
          createdAt: "2026-12-31T02:30:00.000Z",
          updatedAt: "2026-12-31T02:30:00.000Z",
          streaming: false,
          runId: run60,
        },
      },
      {
        id: "asst-1031",
        kind: "message",
        createdAt: "2026-12-31T02:31:00.000Z",
        message: {
          id: MessageId.make("m-1031"),
          role: "assistant",
          text: "已完成全量构建（6/6）与 3 项守门验收，并已派发 L1 独立只读终审。",
          createdAt: "2026-12-31T02:31:00.000Z",
          updatedAt: "2026-12-31T02:31:00.000Z",
          streaming: false,
          runId: run61,
        },
      },
      {
        id: "asst-1032",
        kind: "message",
        createdAt: "2026-12-31T02:32:00.000Z",
        message: {
          id: MessageId.make("m-1032"),
          role: "assistant",
          text: "T3M v1.18.4 全部四项改进已完成实施、全量真机浏览器验证与独立审查，并已提交推送至 main。",
          createdAt: "2026-12-31T02:32:00.000Z",
          updatedAt: "2026-12-31T02:32:00.000Z",
          streaming: false,
          runId: run62,
        },
      },
    ];

    const derivedRows = deriveMessagesTimelineRows({
      timelineEntries: entries,
      isWorking: false,
      turnDiffSummaries: [],
      supportsConversationRollback: false,
    });
    const assistantRows = derivedRows.filter(
      (row): row is Extract<TimelineRow, { kind: "message" }> =>
        row.kind === "message" && row.message.role === "assistant",
    );
    expect(assistantRows).toHaveLength(3);
    expect(assistantRows.map((row) => row.collapseGroupId)).toEqual(["m-1032", "m-1032", "m-1032"]);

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
      renderHtmlRender: () => null,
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

    await using screen = await render(
      <TooltipProvider>
        <TimelineRowCtx.Provider value={sharedState}>
          <TimelineRowActivityCtx.Provider value={activityState}>
            <div style={{ width: 680 }}>
              {assistantRows.map((row) => (
                <div key={row.id} data-testid={`msg-${row.message.id}`}>
                  <AssistantTimelineRow row={row} />
                </div>
              ))}
            </div>
          </TimelineRowActivityCtx.Provider>
        </TimelineRowCtx.Provider>
      </TooltipProvider>,
      { router: false },
    );

    // Only the final assistant message (m-1032) renders the collapse toggle button.
    const allButtons = screen.container.querySelectorAll<HTMLButtonElement>(
      '[data-assistant-collapse-meta="true"]',
    );
    expect(allButtons).toHaveLength(1);
    expect(
      screen.container
        .querySelector('[data-testid="msg-m-1030"]')!
        .querySelector('[data-assistant-collapse-meta="true"]'),
    ).toBeNull();
    expect(
      screen.container
        .querySelector('[data-testid="msg-m-1031"]')!
        .querySelector('[data-assistant-collapse-meta="true"]'),
    ).toBeNull();
    const bottomBtn = screen.container
      .querySelector('[data-testid="msg-m-1032"]')!
      .querySelector<HTMLButtonElement>('[data-assistant-collapse-meta="true"]')!;
    expect(bottomBtn.textContent).toContain("收起回答");

    // Clicking that single button collapses ALL 3 messages together and flips to 展开回答.
    await userEvent.click(bottomBtn);
    await vi.waitFor(() => {
      expect(
        screen.container.querySelectorAll('[data-assistant-collapsed-preview="true"]'),
      ).toHaveLength(3);
      expect(
        screen.container.querySelectorAll('[data-assistant-collapse-meta="true"]'),
      ).toHaveLength(1);
      expect(
        screen.container.querySelector('[data-assistant-collapse-meta="true"]')?.textContent,
      ).toContain("展开回答");
    });

    // Clicking 展开回答 expands all 3 messages back.
    await userEvent.click(
      screen.container.querySelector<HTMLButtonElement>('[data-assistant-collapse-meta="true"]')!,
    );
    await vi.waitFor(() => {
      expect(
        screen.container.querySelectorAll('[data-assistant-collapsed-preview="true"]'),
      ).toHaveLength(0);
      expect(
        screen.container.querySelector('[data-assistant-collapse-meta="true"]')?.textContent,
      ).toContain("收起回答");
    });
  });
});
