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

interface TimelineMessageLike {
  readonly kind: string;
  readonly message?: {
    readonly id: string;
    readonly role: string;
    readonly text: string;
    readonly createdAt: string;
    readonly streaming?: boolean | undefined;
  };
}

/**
 * Stable quiet-turn-item selector for assistant responses.
 * `selectConversationRows` intentionally excludes `assistant_message` so tool calls do not re-render
 * `ChatView`; reading only structural metadata here keeps `ChatView` quiet during token streaming
 * while giving the bottom quick bar and header accurate collapsible response targets.
 */
export function selectAssistantCollapseTargets(
  rows: ReadonlyArray<ThreadStructureVisibleTurnItem>,
): ReadonlyArray<AssistantCollapseTarget> {
  const seen = new Set<string>();
  const out: AssistantCollapseTarget[] = [];
  for (const row of rows) {
    const item = row.item;
    if (item.type !== "assistant_message") continue;
    const id = item.messageId;
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const instant = item.startedAt ?? item.completedAt;
    const createdAt = instant !== null ? DateTime.formatIso(instant) : new Date(0).toISOString();
    out.push({ id, createdAt, streaming: Boolean(item.streaming) });
  }
  return out;
}

export function resolveHeaderAssistantMessages(input: {
  readonly isServerThread: boolean;
  readonly isWorking: boolean;
  readonly serverTargets: ReadonlyArray<AssistantCollapseTarget>;
  readonly timelineEntries: ReadonlyArray<TimelineMessageLike>;
}): ReadonlyArray<AssistantCollapseSummary> {
  const seen = new Set<string>();
  const out: AssistantCollapseSummary[] = [];
  if (input.isServerThread) {
    for (const target of input.serverTargets) {
      if (target.streaming && input.isWorking) continue;
      if (seen.has(target.id)) continue;
      seen.add(target.id);
      out.push({ id: target.id, createdAt: target.createdAt });
    }
  }
  for (const entry of input.timelineEntries) {
    if (
      entry.kind === "message" &&
      entry.message &&
      entry.message.role === "assistant" &&
      (!entry.message.streaming || !input.isWorking) &&
      entry.message.text.trim().length > 0 &&
      !seen.has(entry.message.id)
    ) {
      seen.add(entry.message.id);
      out.push({ id: entry.message.id, createdAt: entry.message.createdAt });
    }
  }
  return out;
}

const TOP_COLLAPSE_MIN_CHARS = 180;
const TOP_COLLAPSE_MIN_LINES = 5;

/**
 * Only show the top-of-reply collapse button on substantial replies so short 1–3 line
 * intermediate commentary messages do not stack back-to-back collapse controls.
 * Short messages remain collapsible via the bottom quick bar's collapse-all toggle.
 */
export function shouldShowTopAssistantCollapseButton(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length === 0) return false;
  if (trimmed.length >= TOP_COLLAPSE_MIN_CHARS) return true;
  let lineCount = 1;
  for (let i = 0; i < trimmed.length; i += 1) {
    if (trimmed.charCodeAt(i) === 10) {
      lineCount += 1;
      if (lineCount >= TOP_COLLAPSE_MIN_LINES) return true;
    }
  }
  return false;
}
