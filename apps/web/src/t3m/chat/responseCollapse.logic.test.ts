import type { ThreadStructureVisibleTurnItem } from "@t3tools/client-runtime/state/shell";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  resolveHeaderAssistantMessages,
  selectAssistantCollapseTargets,
  shouldShowTopAssistantCollapseButton,
} from "./responseCollapse.logic";

function makeVisibleItem(item: Record<string, unknown>): ThreadStructureVisibleTurnItem {
  return { item } as unknown as ThreadStructureVisibleTurnItem;
}

describe("responseCollapse.logic", () => {
  it("extracts assistant_message targets from quiet turn items even when text is stripped", () => {
    const started = DateTime.makeUnsafe("2026-12-30T07:00:00.000Z");
    const completed = DateTime.makeUnsafe("2026-12-30T07:02:00.000Z");
    const rows = [
      makeVisibleItem({ type: "user_message", messageId: "user-1", startedAt: started }),
      makeVisibleItem({ type: "reasoning", id: "r-1" }),
      makeVisibleItem({
        type: "assistant_message",
        messageId: "asst-1",
        startedAt: started,
        completedAt: completed,
        streaming: false,
      }),
      // Duplicate messageId should be deduplicated
      makeVisibleItem({
        type: "assistant_message",
        messageId: "asst-1",
        startedAt: started,
        completedAt: completed,
        streaming: false,
      }),
      makeVisibleItem({
        type: "assistant_message",
        messageId: "asst-2",
        startedAt: null,
        completedAt: completed,
        streaming: true,
      }),
    ];

    const targets = selectAssistantCollapseTargets(rows);
    expect(targets).toEqual([
      { id: "asst-1", createdAt: "2026-12-30T07:00:00.000Z", streaming: false },
      { id: "asst-2", createdAt: "2026-12-30T07:02:00.000Z", streaming: true },
    ]);
  });

  it("populates headerAssistantMessages on server threads while filtering actively streaming replies", () => {
    const serverTargets = [
      { id: "asst-1", createdAt: "2026-12-30T07:00:00.000Z", streaming: false },
      { id: "asst-2", createdAt: "2026-12-30T07:02:00.000Z", streaming: true },
    ];

    // While working, completed replies remain collapsible and the active stream is excluded
    expect(
      resolveHeaderAssistantMessages({
        isServerThread: true,
        isWorking: true,
        serverTargets,
        timelineEntries: [],
      }),
    ).toEqual([{ id: "asst-1", createdAt: "2026-12-30T07:00:00.000Z" }]);

    // Once idle, all assistant replies are included and deduplicated against fallback entries
    expect(
      resolveHeaderAssistantMessages({
        isServerThread: true,
        isWorking: false,
        serverTargets,
        timelineEntries: [
          {
            kind: "message",
            message: {
              id: "asst-1",
              role: "assistant",
              text: "duplicate",
              createdAt: "2026-12-30T07:00:00.000Z",
            },
          },
          {
            kind: "message",
            message: {
              id: "asst-3",
              role: "assistant",
              text: "local fallback reply",
              createdAt: "2026-12-30T07:05:00.000Z",
            },
          },
        ],
      }),
    ).toEqual([
      { id: "asst-1", createdAt: "2026-12-30T07:00:00.000Z" },
      { id: "asst-2", createdAt: "2026-12-30T07:02:00.000Z" },
      { id: "asst-3", createdAt: "2026-12-30T07:05:00.000Z" },
    ]);
  });

  it("hides top per-reply collapse button for short intermediate commentary and shows it for long or multi-line replies", () => {
    expect(shouldShowTopAssistantCollapseButton("")).toBe(false);
    expect(shouldShowTopAssistantCollapseButton("   \n  ")).toBe(false);
    expect(
      shouldShowTopAssistantCollapseButton("正在解析 12 月推特上三份高赞实测清单的原图与链接…"),
    ).toBe(false);
    expect(shouldShowTopAssistantCollapseButton("第一行\n第二行\n第三行\n第四行")).toBe(false);
    expect(shouldShowTopAssistantCollapseButton("第一行\n第二行\n第三行\n第四行\n第五行")).toBe(
      true,
    );
    expect(shouldShowTopAssistantCollapseButton("A".repeat(180))).toBe(true);
  });
});
