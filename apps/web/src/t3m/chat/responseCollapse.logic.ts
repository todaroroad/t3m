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

export interface CollapseGroupRowLike {
  readonly kind?: string | undefined;
  readonly id?: string | undefined;
  readonly collapseGroupId?: string | undefined;
  readonly message?:
    | {
        readonly id?: string | undefined;
        readonly role?: string | undefined;
      }
    | undefined;
}

export interface CollapseGroupRowIndices {
  readonly firstIndex: number;
  readonly lastIndex: number;
  readonly questionRowIndex: number | null;
  readonly questionRowId: string | null;
  readonly questionMessageId: string | null;
}

/**
 * Locate the first and last row indices belonging to a collapse group in LegendList's
 * data array, plus the nearest preceding user question row so both collapse and expand
 * can center on the user's question as a stable visual divider.
 */
export function findCollapseGroupRowIndices(
  rows: ReadonlyArray<CollapseGroupRowLike>,
  collapseGroupId: string,
): CollapseGroupRowIndices | null {
  if (!collapseGroupId) return null;
  let firstIndex = -1;
  let lastIndex = -1;
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    if (!row) continue;
    const rowGroupId =
      row.collapseGroupId ??
      (row.kind === "message" || row.kind === "assistant-meta" ? row.message?.id : row.id);
    if (rowGroupId !== collapseGroupId) continue;
    if (firstIndex === -1) firstIndex = index;
    lastIndex = index;
  }
  if (firstIndex === -1) return null;

  let questionRowIndex: number | null = null;
  let questionRowId: string | null = null;
  let questionMessageId: string | null = null;
  for (let index = firstIndex - 1; index >= 0; index -= 1) {
    const row = rows[index];
    if (row?.kind === "message" && row.message?.role === "user") {
      questionRowIndex = index;
      questionRowId = row.id ?? null;
      questionMessageId = row.message.id ?? null;
      break;
    }
  }

  return {
    firstIndex,
    lastIndex,
    questionRowIndex,
    questionRowId,
    questionMessageId,
  };
}

export interface QuestionAnchorScrollInput {
  readonly questionTop: number;
  readonly questionBottom: number;
  /** Bottom viewport Y of the collapsed reply stack (passed on collapse to avoid clipping the Expand button). */
  readonly collapsedGroupBottom?: number | undefined;
  readonly scrollerTop: number;
  readonly scrollerHeight: number;
  readonly scrollTop: number;
  readonly scrollHeight: number;
  readonly clientHeight: number;
}

const TALL_QUESTION_VIEWPORT_RATIO = 0.45;
const COLLAPSED_VISIBILITY_MARGIN_PX = 16;

/**
 * Centers the user's question bubble vertically on both collapse and expand.
 * Tall questions (>45% viewport) anchor their bottom edge at 50%; on collapse, if a multi-row
 * collapsed stack would clip below the viewport, nudges minimally upward while keeping the
 * question visible.
 */
export function computeQuestionAnchorCenterScrollTop(input: QuestionAnchorScrollInput): number {
  const questionHeight = Math.max(0, input.questionBottom - input.questionTop);
  const anchorY =
    questionHeight > input.scrollerHeight * TALL_QUESTION_VIEWPORT_RATIO
      ? input.questionBottom
      : (input.questionTop + input.questionBottom) / 2;
  let rawTargetTop = input.scrollTop + (anchorY - input.scrollerTop) - input.scrollerHeight / 2;

  if (
    input.collapsedGroupBottom !== undefined &&
    input.collapsedGroupBottom > input.questionBottom
  ) {
    const shift = rawTargetTop - input.scrollTop;
    const projectedGroupBottom = input.collapsedGroupBottom - shift;
    const viewportBottomLimit =
      input.scrollerTop + input.scrollerHeight - COLLAPSED_VISIBILITY_MARGIN_PX;
    if (projectedGroupBottom > viewportBottomLimit) {
      const neededExtraScroll = projectedGroupBottom - viewportBottomLimit;
      const projectedQuestionTop = input.questionTop - shift;
      const maxExtraBeforeClippingQuestion = Math.max(
        0,
        projectedQuestionTop - (input.scrollerTop + COLLAPSED_VISIBILITY_MARGIN_PX),
      );
      rawTargetTop += Math.min(neededExtraScroll, maxExtraBeforeClippingQuestion);
    }
  }

  const maxScrollTop = Math.max(0, input.scrollHeight - input.clientHeight);
  return Math.max(0, Math.min(rawTargetTop, maxScrollTop));
}

/**
 * Fallback when no preceding user question exists: collapse centers the group's midpoint;
 * expand anchors its top start edge at 50%. Clamps naturally to [0, scrollHeight - clientHeight].
 */
export function computeCollapseCenterScrollTop(input: CollapseCenterScrollInput): number {
  const anchorY = input.nextCollapsed ? (input.groupTop + input.groupBottom) / 2 : input.groupTop;
  const rawTargetTop = input.scrollTop + (anchorY - input.scrollerTop) - input.scrollerHeight / 2;
  const maxScrollTop = Math.max(0, input.scrollHeight - input.clientHeight);
  return Math.max(0, Math.min(rawTargetTop, maxScrollTop));
}
