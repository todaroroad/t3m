import { createRef, type ComponentProps } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { type LegendListRef } from "@legendapp/list/react";
import { EnvironmentId, MessageId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";

import "~/index.css";
import { render } from "../../../test/render";
import { MessagesTimeline } from "../../components/chat/MessagesTimeline";
import { SharedTooltipProvider } from "../../components/ui/shared-tooltip";
import { expandAllAssistantResponses } from "../sidebar/t3mSidebarUiState";

const ENVIRONMENT_ID = EnvironmentId.make("environment-local");

type TimelineProps = ComponentProps<typeof MessagesTimeline>;
type Entry = TimelineProps["timelineEntries"][number];

function makeLongParagraphs(prefix: string, paragraphCount: number): string {
  return Array.from(
    { length: paragraphCount },
    (_, i) =>
      `### ${prefix} 第 ${i + 1} 节\n\n` +
      `这是 ${prefix} 的第 ${i + 1} 段详细排查与基线巡检说明，用来模拟真实的超长 Markdown 回答高度，确保单条回答跨越多个视口高度并在虚拟化列表中触发真实的高度测量与回缩重排。`,
  ).join("\n\n");
}

function makeTurnEntries(
  turnNumber: number,
  options: {
    readonly userText: string;
    readonly assistantText: string;
    readonly isoTime: string;
  },
): Entry[] {
  const runId = RunId.make(`run-${turnNumber}`);
  return [
    {
      id: `entry-user-${turnNumber}`,
      kind: "message",
      createdAt: options.isoTime,
      message: {
        id: MessageId.make(`user-${turnNumber}`),
        role: "user",
        text: options.userText,
        runId,
        createdAt: options.isoTime,
        updatedAt: options.isoTime,
        streaming: false,
      },
    },
    {
      id: `entry-asst-${turnNumber}`,
      kind: "message",
      createdAt: options.isoTime,
      message: {
        id: MessageId.make(`asst-${turnNumber}`),
        role: "assistant",
        text: options.assistantText,
        runId,
        createdAt: options.isoTime,
        updatedAt: options.isoTime,
        streaming: false,
      },
    },
  ];
}

function makeBaseProps(threadId: ThreadId, listRef: React.RefObject<LegendListRef | null>) {
  return {
    isWorking: false,
    listRef,
    latestRun: null,
    turnDiffSummaries: [],
    runs: [],
    routeThreadKey: `${ENVIRONMENT_ID}:${threadId}`,
    threadRef: { environmentId: ENVIRONMENT_ID, threadId },
    onOpenThread: () => {},
    onForkFromRun: async () => {},
    supportsConversationRollback: false,
    onRevertToTurnCount: () => {},
    isRevertingCheckpoint: false,
    onImageExpand: () => {},
    activeThreadEnvironmentId: ENVIRONMENT_ID,
    markdownCwd: undefined,
    resolvedTheme: "dark" as const,
    timestampFormat: "24-hour" as const,
    workspaceRoot: undefined,
    anchorMessageId: null,
    onAnchorReady: () => {},
    onAnchorSizeChanged: () => {},
    contentInsetEndAdjustment: 96,
    emptyPlaceholderInset: 0,
    liveFollowEnabled: true,
    onIsAtEndChange: () => {},
  };
}

async function alignCollapseButtonIntoView(
  listRef: React.RefObject<LegendListRef | null>,
  groupId: string,
  expectedText: "收起回答" | "展开回答",
): Promise<HTMLButtonElement> {
  const scroller = listRef.current!.getScrollableNode()!;
  return vi.waitFor(
    () => {
      const groupEl = scroller.querySelector<HTMLElement>(
        `[data-collapse-group-id="${CSS.escape(groupId)}"]`,
      );
      expect(groupEl).toBeInstanceOf(HTMLElement);
      const buttons = Array.from(
        scroller.querySelectorAll<HTMLButtonElement>(
          `[data-collapse-group-id="${CSS.escape(groupId)}"] [data-assistant-collapse-meta="true"]`,
        ),
      );
      const btn = buttons.at(-1);
      expect(btn).toBeInstanceOf(HTMLButtonElement);
      expect(btn!.textContent).toContain(expectedText);
      const sRect = scroller.getBoundingClientRect();
      const bRect = btn!.getBoundingClientRect();
      if (bRect.bottom > sRect.bottom - 24 || bRect.top < sRect.top + 24) {
        void listRef.current!.scrollToOffset({
          offset: Math.max(0, scroller.scrollTop + (bRect.bottom - (sRect.bottom - 80))),
          animated: false,
        });
        throw new Error("aligning button into view");
      }
      return btn!;
    },
    { timeout: 5000 },
  );
}

async function waitUntilStable(check: () => void, requiredConsecutivePasses = 5): Promise<void> {
  let passes = 0;
  await vi.waitFor(
    () => {
      try {
        check();
        passes += 1;
      } catch (error) {
        passes = 0;
        throw error;
      }
      if (passes < requiredConsecutivePasses) {
        throw new Error(`waiting for layout stability (${passes}/${requiredConsecutivePasses})`);
      }
    },
    { timeout: 5000, interval: 60 },
  );
}

describe("T3M LegendList response collapse question-centered scroll", () => {
  it("centers the user question bubble on both collapse and expand, keeps collapsed reply visible underneath, and clamps cleanly on the final turn", async () => {
    const threadId = ThreadId.make(`thread-legend-collapse-${Math.random().toString(36).slice(2)}`);
    const collapseThreadKey = `${ENVIRONMENT_ID}:${threadId}`;
    expandAllAssistantResponses(collapseThreadKey);

    const entries: Entry[] = [];
    for (let i = 1; i <= 7; i += 1) {
      entries.push(
        ...makeTurnEntries(i, {
          userText: `第 ${i} 轮排查问题`,
          assistantText: makeLongParagraphs(`历史回复-${i}`, 8),
          isoTime: `2026-12-17T0${i}:00:00.000Z`,
        }),
      );
    }
    // Turn 8 (11:48): tall earlier reply right above Turn 9
    entries.push(
      ...makeTurnEntries(8, {
        userText: "以后要经常检查吗？",
        assistantText: makeLongParagraphs("不用频繁手动查-1148", 9),
        isoTime: "2026-12-17T11:48:00.000Z",
      }),
    );
    // Turn 9 (11:55): very tall reply the user collapses from its bottom button
    entries.push(
      ...makeTurnEntries(9, {
        userText: "配一下每周巡检",
        assistantText: makeLongParagraphs("定时任务与基线报告-1155", 14),
        isoTime: "2026-12-17T11:55:00.000Z",
      }),
    );
    // Turn 10: follow-up turn below Turn 9
    entries.push(
      ...makeTurnEntries(10, {
        userText: "目前问题是这个样子的，假如说我云端的GCP失守了，会不会影响到本地电脑？",
        assistantText: makeLongParagraphs("GCP失守隔离分析-1205", 5),
        isoTime: "2026-12-17T12:05:00.000Z",
      }),
    );

    const listRef = createRef<LegendListRef | null>();
    await using _screen = await render(
      <SharedTooltipProvider>
        <div style={{ width: 760, height: 560, display: "flex", flexDirection: "column" }}>
          <MessagesTimeline {...makeBaseProps(threadId, listRef)} timelineEntries={entries} />
        </div>
      </SharedTooltipProvider>,
      { router: false },
    );

    await vi.waitFor(
      () => {
        expect(listRef.current?.getScrollableNode()).toBeInstanceOf(HTMLElement);
      },
      { timeout: 5000 },
    );

    const scroller = listRef.current!.getScrollableNode()!;
    const turn9Index = listRef
      .current!.getState()
      .data.findIndex((row) => row.kind === "message" && row.message.id === "asst-9");
    expect(turn9Index).toBeGreaterThan(0);

    // 1. Position bottom of Turn 9 in lower viewport and click `收起回答`
    await listRef.current!.scrollToIndex({
      index: turn9Index,
      viewPosition: 1,
      animated: false,
    });
    const collapseBtn9 = await alignCollapseButtonIntoView(listRef, "asst-9", "收起回答");
    await userEvent.click(collapseBtn9);

    // Turn 9's user question bubble lands dead-center, and collapsed `asst-9` + `展开回答` sit visibly right below it
    const sRect = scroller.getBoundingClientRect();
    let expandBtn9: HTMLButtonElement | null = null;
    await waitUntilStable(() => {
      const userRow9 = scroller.querySelector<HTMLElement>('[data-timeline-row-id="entry-user-9"]');
      expect(userRow9).toBeInstanceOf(HTMLElement);
      const qRect = userRow9!.getBoundingClientRect();
      const qMidY = (qRect.top + qRect.bottom) / 2 - sRect.top;
      expect(Math.abs(qMidY - sRect.height / 2)).toBeLessThanOrEqual(24);

      const collapsedGroup9 = scroller.querySelector<HTMLElement>(
        '[data-collapse-group-id="asst-9"]',
      );
      expect(collapsedGroup9).toBeInstanceOf(HTMLElement);
      expect(
        collapsedGroup9!.querySelector('[data-assistant-collapsed-preview="true"]'),
      ).toBeInstanceOf(HTMLElement);
      expandBtn9 = collapsedGroup9!.querySelector<HTMLButtonElement>(
        '[data-assistant-collapse-meta="true"]',
      );
      expect(expandBtn9).toBeInstanceOf(HTMLButtonElement);
      expect(expandBtn9!.textContent).toContain("展开回答");

      const gRectCollapsed = collapsedGroup9!.getBoundingClientRect();
      expect(gRectCollapsed.top).toBeGreaterThanOrEqual(qRect.bottom - 2);
      expect(gRectCollapsed.bottom).toBeLessThanOrEqual(sRect.bottom);
    });

    // 2. Click `展开回答` on Turn 9 -> user question stays rock-solid in center while full reply opens directly below
    await userEvent.click(expandBtn9!);
    await waitUntilStable(() => {
      const userRow9 = scroller.querySelector<HTMLElement>('[data-timeline-row-id="entry-user-9"]');
      expect(userRow9).toBeInstanceOf(HTMLElement);
      const qRect = userRow9!.getBoundingClientRect();
      const qMidY = (qRect.top + qRect.bottom) / 2 - sRect.top;
      expect(Math.abs(qMidY - sRect.height / 2)).toBeLessThanOrEqual(24);

      const expandedGroup9 = scroller.querySelector<HTMLElement>(
        '[data-collapse-group-id="asst-9"]',
      );
      expect(expandedGroup9).toBeInstanceOf(HTMLElement);
      expect(expandedGroup9!.querySelector('[data-assistant-collapsed-preview="true"]')).toBeNull();
      expect(expandedGroup9!.getBoundingClientRect().top).toBeGreaterThanOrEqual(qRect.bottom - 2);
    });

    // 3. Scroll to final turn (Turn 10) and click `收起回答` -> question & collapsed reply both remain visible and clamped
    await listRef.current!.scrollToEnd({ animated: false });
    const collapseBtn10 = await alignCollapseButtonIntoView(listRef, "asst-10", "收起回答");
    await userEvent.click(collapseBtn10);
    await waitUntilStable(() => {
      const userRow10 = scroller.querySelector<HTMLElement>(
        '[data-timeline-row-id="entry-user-10"]',
      );
      const collapsedGroup10 = scroller.querySelector<HTMLElement>(
        '[data-collapse-group-id="asst-10"]',
      );
      expect(userRow10).toBeInstanceOf(HTMLElement);
      expect(collapsedGroup10).toBeInstanceOf(HTMLElement);
      const qRect10 = userRow10!.getBoundingClientRect();
      const gRect10 = collapsedGroup10!.getBoundingClientRect();
      expect(qRect10.top).toBeGreaterThanOrEqual(sRect.top);
      expect(gRect10.bottom).toBeLessThanOrEqual(sRect.bottom);
      expect(
        collapsedGroup10!.querySelector('[data-assistant-collapse-meta="true"]')?.textContent,
      ).toContain("展开回答");
    });
  });

  it("centers the preceding user question across a multi-run collapse group and immediately yields to user wheel scrolling", async () => {
    const threadId = ThreadId.make(`thread-legend-multi-${Math.random().toString(36).slice(2)}`);
    const collapseThreadKey = `${ENVIRONMENT_ID}:${threadId}`;
    expandAllAssistantResponses(collapseThreadKey);

    const entries: Entry[] = [];
    for (let i = 1; i <= 5; i += 1) {
      entries.push(
        ...makeTurnEntries(i, {
          userText: `前置问题 ${i}`,
          assistantText: makeLongParagraphs(`前置回答-${i}`, 8),
          isoTime: `2026-12-31T0${i}:00:00.000Z`,
        }),
      );
    }

    const run6a = RunId.make("run-6a");
    const run6b = RunId.make("run-6b");
    const run6c = RunId.make("run-6c");
    entries.push(
      {
        id: "entry-user-6",
        kind: "message",
        createdAt: "2026-12-31T10:29:00.000Z",
        message: {
          id: MessageId.make("user-6"),
          role: "user",
          text: "去掉多余的收起按钮",
          runId: run6a,
          createdAt: "2026-12-31T10:29:00.000Z",
          updatedAt: "2026-12-31T10:29:00.000Z",
          streaming: false,
        },
      },
      {
        id: "entry-asst-6a",
        kind: "message",
        createdAt: "2026-12-31T10:30:00.000Z",
        message: {
          id: MessageId.make("asst-6a"),
          role: "assistant",
          text: makeLongParagraphs("阶段进度-1030", 5),
          runId: run6a,
          createdAt: "2026-12-31T10:30:00.000Z",
          updatedAt: "2026-12-31T10:30:00.000Z",
          streaming: false,
        },
      },
      {
        id: "entry-asst-6b",
        kind: "message",
        createdAt: "2026-12-31T10:31:00.000Z",
        message: {
          id: MessageId.make("asst-6b"),
          role: "assistant",
          text: makeLongParagraphs("阶段进度-1031", 5),
          runId: run6b,
          createdAt: "2026-12-31T10:31:00.000Z",
          updatedAt: "2026-12-31T10:31:00.000Z",
          streaming: false,
        },
      },
      {
        id: "entry-asst-6c",
        kind: "message",
        createdAt: "2026-12-31T10:32:00.000Z",
        message: {
          id: MessageId.make("asst-6c"),
          role: "assistant",
          text: makeLongParagraphs("最终结论-1032", 8),
          runId: run6c,
          createdAt: "2026-12-31T10:32:00.000Z",
          updatedAt: "2026-12-31T10:32:00.000Z",
          streaming: false,
        },
      },
      ...makeTurnEntries(7, {
        userText: "后续追问",
        assistantText: makeLongParagraphs("后续回答-1040", 6),
        isoTime: "2026-12-31T10:40:00.000Z",
      }),
    );

    const listRef = createRef<LegendListRef | null>();
    await using _screen = await render(
      <SharedTooltipProvider>
        <div style={{ width: 760, height: 560, display: "flex", flexDirection: "column" }}>
          <MessagesTimeline {...makeBaseProps(threadId, listRef)} timelineEntries={entries} />
        </div>
      </SharedTooltipProvider>,
      { router: false },
    );

    await vi.waitFor(
      () => {
        expect(listRef.current?.getScrollableNode()).toBeInstanceOf(HTMLElement);
      },
      { timeout: 5000 },
    );

    const scroller = listRef.current!.getScrollableNode()!;
    const lastIdx = listRef
      .current!.getState()
      .data.findIndex((row) => row.kind === "message" && row.message.id === "asst-6c");
    expect(lastIdx).toBeGreaterThan(0);

    await listRef.current!.scrollToIndex({ index: lastIdx, viewPosition: 1, animated: false });
    const collapseBtn = await alignCollapseButtonIntoView(listRef, "asst-6c", "收起回答");

    expect(
      scroller.querySelectorAll(
        '[data-collapse-group-id="asst-6c"] [data-assistant-collapse-meta="true"]',
      ),
    ).toHaveLength(1);

    await userEvent.click(collapseBtn);
    const sRect = scroller.getBoundingClientRect();
    await waitUntilStable(() => {
      const userRow6 = scroller.querySelector<HTMLElement>('[data-timeline-row-id="entry-user-6"]');
      expect(userRow6).toBeInstanceOf(HTMLElement);
      const qRect = userRow6!.getBoundingClientRect();
      const qMidY = (qRect.top + qRect.bottom) / 2 - sRect.top;
      expect(qRect.top).toBeGreaterThanOrEqual(sRect.top);
      expect(Math.abs(qMidY - sRect.height / 2)).toBeLessThanOrEqual(48);

      const groupNodes = Array.from(
        scroller.querySelectorAll<HTMLElement>('[data-collapse-group-id="asst-6c"]'),
      );
      expect(groupNodes.length).toBe(3);
      const groupBottom = Math.max(...groupNodes.map((n) => n.getBoundingClientRect().bottom));
      expect(groupBottom).toBeLessThanOrEqual(sRect.bottom);
    });

    // Expanding immediately yields to user wheel scrolling without fighting back
    const expandBtn = scroller.querySelector<HTMLButtonElement>(
      '[data-collapse-group-id="asst-6c"] [data-assistant-collapse-meta="true"]',
    )!;
    await userEvent.click(expandBtn);
    scroller.dispatchEvent(new WheelEvent("wheel", { deltaY: -120, bubbles: true }));
    const manualScrollTop = Math.max(0, scroller.scrollTop - 220);
    scroller.scrollTop = manualScrollTop;
    await waitUntilStable(() => {
      expect(Math.abs(scroller.scrollTop - manualScrollTop)).toBeLessThanOrEqual(4);
    }, 4);
  });

  it("falls back to centering the collapsed reply itself when no preceding user question exists", async () => {
    const threadId = ThreadId.make(`thread-legend-no-user-${Math.random().toString(36).slice(2)}`);
    const collapseThreadKey = `${ENVIRONMENT_ID}:${threadId}`;
    expandAllAssistantResponses(collapseThreadKey);

    const run0 = RunId.make("run-open-0");
    const entries: Entry[] = [
      {
        id: "entry-asst-open",
        kind: "message",
        createdAt: "2026-12-31T08:00:00.000Z",
        message: {
          id: MessageId.make("asst-open"),
          role: "assistant",
          text: makeLongParagraphs("定时巡检首条汇报", 10),
          runId: run0,
          createdAt: "2026-12-31T08:00:00.000Z",
          updatedAt: "2026-12-31T08:00:00.000Z",
          streaming: false,
        },
      },
      ...makeTurnEntries(1, {
        userText: "收到，帮我看细节",
        assistantText: makeLongParagraphs("后续细节说明", 8),
        isoTime: "2026-12-31T08:10:00.000Z",
      }),
    ];

    const listRef = createRef<LegendListRef | null>();
    await using _screen = await render(
      <SharedTooltipProvider>
        <div style={{ width: 760, height: 560, display: "flex", flexDirection: "column" }}>
          <MessagesTimeline {...makeBaseProps(threadId, listRef)} timelineEntries={entries} />
        </div>
      </SharedTooltipProvider>,
      { router: false },
    );

    await vi.waitFor(
      () => {
        expect(listRef.current?.getScrollableNode()).toBeInstanceOf(HTMLElement);
      },
      { timeout: 5000 },
    );

    const scroller = listRef.current!.getScrollableNode()!;
    await listRef.current!.scrollToIndex({ index: 0, viewPosition: 1, animated: false });
    const collapseBtn = await alignCollapseButtonIntoView(listRef, "asst-open", "收起回答");
    await userEvent.click(collapseBtn);

    const sRect = scroller.getBoundingClientRect();
    await waitUntilStable(() => {
      const collapsedOpen = scroller.querySelector<HTMLElement>(
        '[data-collapse-group-id="asst-open"]',
      );
      expect(collapsedOpen).toBeInstanceOf(HTMLElement);
      const rect = collapsedOpen!.getBoundingClientRect();
      expect(rect.top).toBeGreaterThanOrEqual(sRect.top);
      expect(rect.bottom).toBeLessThanOrEqual(sRect.bottom);
      expect(
        collapsedOpen!.querySelector('[data-assistant-collapse-meta="true"]')?.textContent,
      ).toContain("展开回答");
    });
  });
});
