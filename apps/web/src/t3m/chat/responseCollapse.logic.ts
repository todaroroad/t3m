import type { ThreadStructureVisibleTurnItem } from "@t3tools/client-runtime/state/shell";
import * as DateTime from "effect/DateTime";

export interface AssistantCollapseTarget {
  readonly id: string;
  readonly createdAt: string;
  readonly streaming: boolean;
}

export interface AssistantCollapseSummary {
  readonly id: string;
  readonly createdAt: string;
}

interface TimelineEntryLike {
  readonly id?: string;
  readonly kind: string;
  readonly createdAt?: string;
  readonly runId?: string | null;
  readonly proposedPlan?: {
    readonly runId?: string | null;
  };
  readonly message?: {
    readonly id: string;
    readonly role: string;
    readonly text: string;
    readonly createdAt: string;
    readonly streaming?: boolean | undefined;
    readonly runId?: string | null;
  };
}

/**
 * Stable quiet-turn-item selector for assistant responses (and standalone plan cards).
 * `selectConversationRows` intentionally excludes `assistant_message` so tool calls do not re-render
 * `ChatView`; reading only structural metadata here keeps `ChatView` quiet during token streaming
 * while giving the bottom quick bar and header accurate collapsible response targets.
 */
export function selectAssistantCollapseTargets(
  rows: ReadonlyArray<ThreadStructureVisibleTurnItem>,
): ReadonlyArray<AssistantCollapseTarget> {
  const seen = new Set<string>();
  const assistantRunIds = new Set<string>();
  const out: AssistantCollapseTarget[] = [];
  for (const row of rows) {
    const item = row.item;
    if (item.type !== "assistant_message") continue;
    if (item.runId !== null) assistantRunIds.add(item.runId);
    const id = item.messageId;
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const instant = item.startedAt ?? item.completedAt;
    const createdAt = instant !== null ? DateTime.formatIso(instant) : new Date(0).toISOString();
    out.push({ id, createdAt, streaming: Boolean(item.streaming) });
  }
  for (const row of rows) {
    const item = row.item;
    if (item.type !== "proposed_plan") continue;
    if (item.runId !== null && assistantRunIds.has(item.runId)) continue;
    if (!item.id || seen.has(item.id)) continue;
    seen.add(item.id);
    const instant = item.startedAt ?? item.completedAt;
    const createdAt = instant !== null ? DateTime.formatIso(instant) : new Date(0).toISOString();
    out.push({ id: item.id, createdAt, streaming: Boolean(item.streaming) });
  }
  return out;
}

export function resolveHeaderAssistantMessages(input: {
  readonly isServerThread: boolean;
  readonly isWorking: boolean;
  readonly serverTargets: ReadonlyArray<AssistantCollapseTarget>;
  readonly timelineEntries: ReadonlyArray<TimelineEntryLike>;
}): ReadonlyArray<AssistantCollapseSummary> {
  const seen = new Set<string>();
  const coveredRunIds = new Set<string>();
  const cardRunIds = new Set<string>();
  const out: AssistantCollapseSummary[] = [];

  for (const entry of input.timelineEntries) {
    if (entry.kind === "html-render" || entry.kind === "mcp-app") {
      if (entry.runId) cardRunIds.add(entry.runId);
    } else if (entry.kind === "proposed-plan" && entry.proposedPlan?.runId) {
      cardRunIds.add(entry.proposedPlan.runId);
    }
  }

  if (input.isServerThread) {
    for (const target of input.serverTargets) {
      if (target.streaming && input.isWorking) continue;
      if (seen.has(target.id)) continue;
      seen.add(target.id);
      out.push({ id: target.id, createdAt: target.createdAt });
    }
  }

  for (const entry of input.timelineEntries) {
    if (entry.kind === "message" && entry.message && entry.message.role === "assistant") {
      if (entry.message.runId) coveredRunIds.add(entry.message.runId);
      const hasContent =
        entry.message.text.trim().length > 0 ||
        (entry.message.runId ? cardRunIds.has(entry.message.runId) : false);
      if (
        (!entry.message.streaming || !input.isWorking) &&
        hasContent &&
        !seen.has(entry.message.id)
      ) {
        seen.add(entry.message.id);
        out.push({ id: entry.message.id, createdAt: entry.message.createdAt });
      }
    }
  }

  for (const entry of input.timelineEntries) {
    if (
      entry.kind !== "html-render" &&
      entry.kind !== "proposed-plan" &&
      entry.kind !== "mcp-app"
    ) {
      continue;
    }
    const entryRunId =
      entry.kind === "proposed-plan" ? (entry.proposedPlan?.runId ?? null) : (entry.runId ?? null);
    if (entryRunId && coveredRunIds.has(entryRunId)) continue;
    const id = entry.id;
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, createdAt: entry.createdAt ?? new Date(0).toISOString() });
  }

  return out;
}

export interface CollapseCenterScrollInput {
  readonly nextCollapsed: boolean;
  readonly groupTop: number;
  readonly groupBottom: number;
  readonly scrollerTop: number;
  readonly scrollerHeight: number;
  readonly scrollTop: number;
  readonly scrollHeight: number;
  readonly clientHeight: number;
}

/**
 * Collapse centers the group's midpoint; expand anchors its top start edge at 50%.
 * Clamps to [0, scrollHeight - clientHeight] so the final turn rests naturally at bottom.
 */
export function computeCollapseCenterScrollTop(input: CollapseCenterScrollInput): number {
  const anchorY = input.nextCollapsed ? (input.groupTop + input.groupBottom) / 2 : input.groupTop;
  const rawTargetTop = input.scrollTop + (anchorY - input.scrollerTop) - input.scrollerHeight / 2;
  const maxScrollTop = Math.max(0, input.scrollHeight - input.clientHeight);
  return Math.max(0, Math.min(rawTargetTop, maxScrollTop));
}
