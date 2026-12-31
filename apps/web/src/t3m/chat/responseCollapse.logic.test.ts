import type { ThreadStructureVisibleTurnItem } from "@t3tools/client-runtime/state/shell";
import { MessageId, RunId } from "@t3tools/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { deriveMessagesTimelineRows } from "../../components/chat/MessagesTimeline.logic";
import type { TimelineEntry } from "../../session-logic";
import {
  computeCollapseCenterScrollTop,
  computeQuestionAnchorCenterScrollTop,
  findCollapseGroupRowIndices,
  resolveHeaderAssistantMessages,
  selectAssistantCollapseTargets,
} from "./responseCollapse.logic";

function makeVisibleItem(item: Record<string, unknown>): ThreadStructureVisibleTurnItem {
  return { item } as unknown as ThreadStructureVisibleTurnItem;
}

describe("responseCollapse.logic", () => {
  it("extracts assistant_message targets and standalone proposed_plan cards while skipping plans owned by an assistant run", () => {
    const started = DateTime.makeUnsafe("2026-12-30T07:00:00.000Z");
    const completed = DateTime.makeUnsafe("2026-12-30T07:02:00.000Z");
    const rows = [
      makeVisibleItem({ type: "user_message", messageId: "user-1", startedAt: started }),
      makeVisibleItem({ type: "reasoning", id: "r-1" }),
      makeVisibleItem({
        type: "assistant_message",
        messageId: "asst-1",
        runId: "run-1",
        startedAt: started,
        completedAt: completed,
        streaming: false,
      }),
      makeVisibleItem({
        type: "proposed_plan",
        id: "plan-owned",
        runId: "run-1",
        startedAt: started,
        completedAt: completed,
        streaming: false,
      }),
      makeVisibleItem({
        type: "proposed_plan",
        id: "plan-standalone",
        runId: "run-plan-only",
        startedAt: started,
        completedAt: completed,
        streaming: false,
      }),
      makeVisibleItem({
        type: "assistant_message",
        messageId: "asst-1",
        runId: "run-1",
        startedAt: started,
        completedAt: completed,
        streaming: false,
      }),
      makeVisibleItem({
        type: "assistant_message",
        messageId: "asst-2",
        runId: "run-2",
        startedAt: null,
        completedAt: completed,
        streaming: true,
      }),
    ];

    const targets = selectAssistantCollapseTargets(rows);
    expect(targets).toEqual([
      { id: "asst-1", createdAt: "2026-12-30T07:00:00.000Z", streaming: false },
      { id: "asst-2", createdAt: "2026-12-30T07:02:00.000Z", streaming: true },
      { id: "plan-standalone", createdAt: "2026-12-30T07:00:00.000Z", streaming: false },
    ]);
  });

  it("populates headerAssistantMessages for assistant replies, empty replies with companion cards, and standalone cards", () => {
    const serverTargets = [
      { id: "asst-1", createdAt: "2026-12-30T07:00:00.000Z", streaming: false },
      { id: "asst-2", createdAt: "2026-12-30T07:02:00.000Z", streaming: true },
    ];

    expect(
      resolveHeaderAssistantMessages({
        isServerThread: true,
        isWorking: true,
        serverTargets,
        timelineEntries: [],
      }),
    ).toEqual([{ id: "asst-1", createdAt: "2026-12-30T07:00:00.000Z" }]);

    expect(
      resolveHeaderAssistantMessages({
        isServerThread: false,
        isWorking: false,
        serverTargets: [],
        timelineEntries: [
          {
            id: "html-1",
            kind: "html-render",
            runId: "run-card-with-empty",
            createdAt: "2026-12-30T07:01:00.000Z",
          },
          {
            kind: "message",
            message: {
              id: "asst-empty",
              role: "assistant",
              text: "",
              runId: "run-card-with-empty",
              createdAt: "2026-12-30T07:01:05.000Z",
            },
          },
          {
            id: "html-solo",
            kind: "html-render",
            runId: "run-solo",
            createdAt: "2026-12-30T07:04:00.000Z",
          },
        ],
      }),
    ).toEqual([
      { id: "asst-empty", createdAt: "2026-12-30T07:01:05.000Z" },
      { id: "html-solo", createdAt: "2026-12-30T07:04:00.000Z" },
    ]);
  });

  it("computes center scroll targets: midpoint on collapse, start edge on expand, and natural bottom clamp on final turn", () => {
    // Collapse in middle of thread: midpoint (1048) placed at viewport center (300) -> scrollTop 748
    expect(
      computeCollapseCenterScrollTop({
        nextCollapsed: true,
        groupTop: 1000 - 1496,
        groupBottom: 1096 - 1496,
        scrollerTop: 0,
        scrollerHeight: 600,
        scrollTop: 1496,
        scrollHeight: 2096,
        clientHeight: 600,
      }),
    ).toBe(748);

    // Expand very long 3000px turn: START edge (groupTop=1000) placed at viewport center (300) -> scrollTop 700
    expect(
      computeCollapseCenterScrollTop({
        nextCollapsed: false,
        groupTop: 1000 - 748,
        groupBottom: 4000 - 748,
        scrollerTop: 0,
        scrollerHeight: 600,
        scrollTop: 748,
        scrollHeight: 5000,
        clientHeight: 600,
      }),
    ).toBe(700);

    // Collapse very last turn at bottom of thread: clamps naturally to maxScrollTop (496) without fake blank space
    expect(
      computeCollapseCenterScrollTop({
        nextCollapsed: true,
        groupTop: 1000 - 496,
        groupBottom: 1096 - 496,
        scrollerTop: 0,
        scrollerHeight: 600,
        scrollTop: 496,
        scrollHeight: 1096,
        clientHeight: 600,
      }),
    ).toBe(496);

    // Near top of thread: clamps cleanly to 0
    expect(
      computeCollapseCenterScrollTop({
        nextCollapsed: false,
        groupTop: 80,
        groupBottom: 480,
        scrollerTop: 0,
        scrollerHeight: 600,
        scrollTop: 0,
        scrollHeight: 1600,
        clientHeight: 600,
      }),
    ).toBe(0);
  });

  it("links html-render cards and intermediate messages to the turn terminal assistant collapseGroupId while keeping solo cards standalone", () => {
    const run1 = RunId.make("run-1");
    const run2 = RunId.make("run-2");
    const entries: TimelineEntry[] = [
      {
        id: "u-1",
        kind: "message",
        createdAt: "2026-12-30T07:00:00.000Z",
        message: {
          id: MessageId.make("u-1"),
          role: "user",
          text: "给我 3 个方案",
          createdAt: "2026-12-30T07:00:00.000Z",
          updatedAt: "2026-12-30T07:00:00.000Z",
          streaming: false,
          runId: run1,
        },
      },
      {
        id: "html-1",
        kind: "html-render",
        createdAt: "2026-12-30T07:00:10.000Z",
        runId: run1,
        htmlRender: { attachmentId: "att-1", title: "3 套方案对比", height: 420 },
      },
      {
        id: "asst-mid",
        kind: "message",
        createdAt: "2026-12-30T07:00:12.000Z",
        message: {
          id: MessageId.make("asst-mid"),
          role: "assistant",
          text: "已渲染完成，下面补充要点。",
          createdAt: "2026-12-30T07:00:12.000Z",
          updatedAt: "2026-12-30T07:00:12.000Z",
          streaming: false,
          runId: run1,
        },
      },
      {
        id: "asst-final",
        kind: "message",
        createdAt: "2026-12-30T07:00:20.000Z",
        message: {
          id: MessageId.make("asst-final"),
          role: "assistant",
          text: "请选版本 A / B / C。",
          createdAt: "2026-12-30T07:00:20.000Z",
          updatedAt: "2026-12-30T07:00:20.000Z",
          streaming: false,
          runId: run1,
        },
      },
      {
        id: "u-2",
        kind: "message",
        createdAt: "2026-12-30T07:05:00.000Z",
        message: {
          id: MessageId.make("u-2"),
          role: "user",
          text: "只画图",
          createdAt: "2026-12-30T07:05:00.000Z",
          updatedAt: "2026-12-30T07:05:00.000Z",
          streaming: false,
          runId: run2,
        },
      },
      {
        id: "html-solo",
        kind: "html-render",
        createdAt: "2026-12-30T07:05:10.000Z",
        runId: run2,
        htmlRender: { attachmentId: "att-2", title: "独立图表", height: 360 },
      },
    ];

    const rows = deriveMessagesTimelineRows({
      timelineEntries: entries,
      isWorking: false,
      turnDiffSummaries: [],
      supportsConversationRollback: false,
    });

    const html1Row = rows.find((row) => row.kind === "html-render" && row.id === "html-1");
    const midRow = rows.find((row) => row.kind === "message" && row.id === "asst-mid");
    const finalRow = rows.find((row) => row.kind === "message" && row.id === "asst-final");
    const soloRow = rows.find((row) => row.kind === "html-render" && row.id === "html-solo");

    expect(html1Row?.kind).toBe("html-render");
    if (html1Row?.kind === "html-render") {
      expect(html1Row.collapseGroupId).toBe("asst-final");
      expect(html1Row.collapseStandalone).toBe(false);
    }
    if (midRow?.kind === "message") {
      expect(midRow.collapseGroupId).toBe("asst-final");
      expect(midRow.showAssistantMeta).toBe(false);
    }
    if (finalRow?.kind === "message") {
      expect(finalRow.collapseGroupId).toBe("asst-final");
      expect(finalRow.showAssistantMeta).toBe(true);
      expect(finalRow.hasCollapseCompanionCards).toBe(true);
    }
    if (soloRow?.kind === "html-render") {
      expect(soloRow.collapseGroupId).toBe("html-solo");
      expect(soloRow.collapseStandalone).toBe(true);
    }
  });

  it("finds collapse group bounds and nearest preceding user question row (with null fallback when none precedes)", () => {
    const rows = [
      { kind: "message", id: "entry-open", message: { id: "asst-open", role: "assistant" } },
      { kind: "message", id: "entry-u1", message: { id: "u1", role: "user" } },
      { kind: "html-render", id: "html-1", collapseGroupId: "asst-final" },
      {
        kind: "message",
        id: "entry-mid",
        message: { id: "asst-mid", role: "assistant" },
        collapseGroupId: "asst-final",
      },
      {
        kind: "message",
        id: "entry-final",
        message: { id: "asst-final", role: "assistant" },
        collapseGroupId: "asst-final",
      },
      {
        kind: "assistant-meta",
        id: "meta-final",
        message: { id: "asst-final", role: "assistant" },
      },
      { kind: "message", id: "entry-u2", message: { id: "u2", role: "user" } },
      { kind: "message", id: "entry-single", message: { id: "asst-single", role: "assistant" } },
      { kind: "proposed-plan", id: "plan-solo" },
    ];

    expect(findCollapseGroupRowIndices(rows, "asst-open")).toEqual({
      firstIndex: 0,
      lastIndex: 0,
      questionRowIndex: null,
      questionRowId: null,
      questionMessageId: null,
    });
    expect(findCollapseGroupRowIndices(rows, "asst-final")).toEqual({
      firstIndex: 2,
      lastIndex: 5,
      questionRowIndex: 1,
      questionRowId: "entry-u1",
      questionMessageId: "u1",
    });
    expect(findCollapseGroupRowIndices(rows, "asst-single")).toEqual({
      firstIndex: 7,
      lastIndex: 7,
      questionRowIndex: 6,
      questionRowId: "entry-u2",
      questionMessageId: "u2",
    });
    expect(findCollapseGroupRowIndices(rows, "plan-solo")).toEqual({
      firstIndex: 8,
      lastIndex: 8,
      questionRowIndex: 6,
      questionRowId: "entry-u2",
      questionMessageId: "u2",
    });
    expect(findCollapseGroupRowIndices(rows, "missing")).toBeNull();
    expect(findCollapseGroupRowIndices(rows, "")).toBeNull();
  });

  it("centers normal user question midpoint at 50% and anchors tall question bottom at 50%", () => {
    expect(
      computeQuestionAnchorCenterScrollTop({
        questionTop: 1000 - 1500,
        questionBottom: 1080 - 1500,
        scrollerTop: 0,
        scrollerHeight: 600,
        scrollTop: 1500,
        scrollHeight: 3000,
        clientHeight: 600,
      }),
    ).toBe(740);

    expect(
      computeQuestionAnchorCenterScrollTop({
        questionTop: 1000 - 1500,
        questionBottom: 1400 - 1500,
        scrollerTop: 0,
        scrollerHeight: 600,
        scrollTop: 1500,
        scrollHeight: 3000,
        clientHeight: 600,
      }),
    ).toBe(1100);

    // Clamps cleanly at top (0) and bottom (maxScrollTop)
    expect(
      computeQuestionAnchorCenterScrollTop({
        questionTop: 40,
        questionBottom: 100,
        scrollerTop: 0,
        scrollerHeight: 600,
        scrollTop: 0,
        scrollHeight: 2000,
        clientHeight: 600,
      }),
    ).toBe(0);
    expect(
      computeQuestionAnchorCenterScrollTop({
        questionTop: 500,
        questionBottom: 560,
        scrollerTop: 0,
        scrollerHeight: 600,
        scrollTop: 1400,
        scrollHeight: 2000,
        clientHeight: 600,
      }),
    ).toBe(1400);

    // Multi-row collapsed stack clipping 20px below bottom nudges scroll up just enough to keep Expand button visible
    expect(
      computeQuestionAnchorCenterScrollTop({
        questionTop: 1000 - 1500,
        questionBottom: 1060 - 1500,
        collapsedGroupBottom: 1340 - 1500,
        scrollerTop: 0,
        scrollerHeight: 560,
        scrollTop: 1500,
        scrollHeight: 3000,
        clientHeight: 560,
      }),
    ).toBe(796);
  });
});
