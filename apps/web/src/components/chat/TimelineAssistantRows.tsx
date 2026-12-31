import { htmlRenderCitation } from "@t3tools/client-runtime/html-render-citation";
import { ReadAloudButton, toastReadAloudError } from "./ReadAloudButton";
import {
  clearReadAloudHover,
  hoverReadAloudWord,
  jumpReadAloudOnClick,
  readAloudHighlightRoot,
} from "../../speech/readAloudHighlight";
import { shouldPreserveAssistantLineBreaks } from "@t3tools/shared/assistantInsights";
import { MessageId, type TurnItemId } from "@t3tools/contracts/baseSchemas";
import { canForkProjectedAssistantItem } from "@t3tools/client-runtime/state/thread-workflows";
import {
  agentDelegateWorktrees,
  agentGitDirectories,
  agentWorkingDirectories,
} from "@t3tools/client-runtime/workspace-basename-lookup";
import { T, useGT, useMessages } from "gt-react";
import { use, useState } from "react";
import { type ChatMessage } from "../../types";
import ChatMarkdown from "../ChatMarkdown";
import {
  ChevronDownIcon,
  ChevronUpIcon,
  FileTextIcon,
  GitForkIcon,
  LayoutGridIcon,
  ReplyIcon,
} from "lucide-react";
import {
  isAssistantResponseCollapsed,
  setAssistantResponseCollapsed,
  useThreadResponseCollapseState,
} from "../../t3m/sidebar/t3mSidebarUiState";
import { computeCollapseCenterScrollTop } from "../../t3m/chat/responseCollapse.logic";
import { captureAssistantMessageOpening } from "~/lib/assistantTextSelection";
import { responseContextRecord } from "~/lib/composerContextRecords";
import { Button } from "../ui/button";
import { ProposedPlanCard } from "./ProposedPlanCard";
import { ThreadFindTimelineContext } from "./ThreadFindProvider";
import { HtmlRenderFrame } from "./HtmlRenderFrame";
import { McpAppFrame } from "./McpAppFrame";
import { readResponseSubagents, useAssistantMessageText } from "../../state/entities";
import { MessageCopyButton } from "./MessageCopyButton";
import { AssistantCitationSource } from "./AssistantCitationSource";
import { resolveAssistantMessageCopyState } from "./MessagesTimeline.logic";
import { cn } from "~/lib/utils";
import { formatChatTimestampTooltip, formatDayAwareTimestamp } from "../../timestampFormat";
import { readEnvironmentThreadsWithFamily, readThreadTurnItems } from "../../state/entities";
import { useV2ItemSupport } from "../../state/v2ItemSupport";
import { TimelineRowCtx, TimelineRowActivityCtx, type TimelineRow } from "./timelineRowContext";
import { MESSAGE_HEADING_LEVEL, MessageAuthorHeading } from "./TimelineRowParts";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

function summarizeCollapsedAssistantText(text: string): {
  readonly preview: string;
  readonly countLabel: string;
} {
  const cleaned = text
    .replace(/```[\s\S]*?```/g, " [代码块] ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " [媒体] ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^[#>\-*+\s]+/gm, " ")
    .replace(/[`*_~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const preview = cleaned
    ? cleaned.length > 96
      ? `${cleaned.slice(0, 96)}…`
      : cleaned
    : "已折叠回答内容";
  const charCount = text.trim().length;
  return {
    preview,
    countLabel: `${charCount.toLocaleString()} 字`,
  };
}

let cancelPendingCollapseScroll: (() => void) | null = null;

function findScrollableAncestor(start: HTMLElement | null): HTMLElement | null {
  let node = start?.parentElement ?? null;
  while (node) {
    const style = window.getComputedStyle(node);
    const overflowY = style.overflowY;
    if (
      (overflowY === "auto" || overflowY === "scroll" || overflowY === "overlay") &&
      node.scrollHeight > node.clientHeight + 1
    ) {
      return node;
    }
    node = node.parentElement;
  }
  return (
    start?.closest<HTMLElement>(
      "[data-timeline-viewport], [data-assistant-citation-viewport], .overflow-y-auto",
    ) ?? null
  );
}

function resolveCollapseThreadKey(ctx: {
  readonly threadRef: { readonly environmentId: string; readonly threadId: string } | null;
  readonly activeThreadEnvironmentId: string;
}): string {
  return ctx.threadRef
    ? `${ctx.threadRef.environmentId}:${ctx.threadRef.threadId}`
    : `${ctx.activeThreadEnvironmentId}:readonly`;
}

function toggleCollapseGroupWithCenterScroll(
  threadKey: string,
  collapseGroupId: string,
  nextCollapsed: boolean,
  triggerEl: HTMLElement | null,
  listRef?: React.RefObject<{
    getScrollableNode: () => HTMLElement | null;
    cancelScroll: () => void;
  } | null>,
): void {
  cancelPendingCollapseScroll?.();
  cancelPendingCollapseScroll = null;

  setAssistantResponseCollapsed(threadKey, collapseGroupId, nextCollapsed);

  if (typeof window === "undefined" || typeof document === "undefined") return;

  let cancelled = false;
  let frame1: number | null = null;
  let frame2: number | null = null;
  cancelPendingCollapseScroll = () => {
    cancelled = true;
    if (frame1 !== null) cancelAnimationFrame(frame1);
    if (frame2 !== null) cancelAnimationFrame(frame2);
  };

  const applyScroll = () => {
    if (cancelled) return;
    cancelPendingCollapseScroll = null;
    const list = listRef?.current ?? null;
    const scroller = list?.getScrollableNode() ?? findScrollableAncestor(triggerEl);
    if (!scroller || scroller.scrollHeight <= scroller.clientHeight + 1) return;

    const escaped = CSS.escape(collapseGroupId);
    const scopeRoot: ParentNode = scroller;
    let groupNodes = Array.from(
      scopeRoot.querySelectorAll<HTMLElement>(`[data-collapse-group-id="${escaped}"]`),
    );
    if (groupNodes.length === 0) {
      groupNodes = Array.from(
        scopeRoot.querySelectorAll<HTMLElement>(`[data-message-id="${escaped}"]`),
      );
    }
    if (groupNodes.length === 0 && triggerEl && scroller.contains(triggerEl)) {
      groupNodes = [triggerEl];
    }
    const rects = groupNodes
      .map((node) => node.getBoundingClientRect())
      .filter((rect) => rect.height > 0);
    if (rects.length === 0) return;

    const groupTop = Math.min(...rects.map((rect) => rect.top));
    const groupBottom = Math.max(...rects.map((rect) => rect.bottom));
    const scrollerRect = scroller.getBoundingClientRect();
    const targetTop = computeCollapseCenterScrollTop({
      nextCollapsed,
      groupTop,
      groupBottom,
      scrollerTop: scrollerRect.top,
      scrollerHeight: scrollerRect.height,
      scrollTop: scroller.scrollTop,
      scrollHeight: scroller.scrollHeight,
      clientHeight: scroller.clientHeight,
    });

    list?.cancelScroll();
    const reducedMotion =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (typeof scroller.scrollTo === "function") {
      scroller.scrollTo({
        top: targetTop,
        behavior: reducedMotion ? "auto" : "smooth",
      });
    } else {
      scroller.scrollTop = targetTop;
    }
  };

  frame1 = requestAnimationFrame(() => {
    frame1 = null;
    if (cancelled) return;
    frame2 = requestAnimationFrame(() => {
      frame2 = null;
      applyScroll();
    });
  });
}

function summarizeProposedPlanTitle(markdown: string): {
  readonly title: string;
  readonly countLabel: string;
} {
  const firstHeading = markdown
    .split(/\r?\n/)
    .map((line) => line.replace(/^#+\s*/, "").trim())
    .find((line) => line.length > 0);
  const title = firstHeading
    ? firstHeading.length > 72
      ? `${firstHeading.slice(0, 72)}…`
      : firstHeading
    : "方案计划";
  return {
    title,
    countLabel: `${markdown.trim().length.toLocaleString()} 字`,
  };
}

function ResponseCollapseToggleButton({
  collapsed,
  onToggle,
}: {
  readonly collapsed: boolean;
  readonly onToggle: (triggerEl: HTMLElement) => void;
}) {
  return (
    <button
      type="button"
      data-assistant-collapse-meta="true"
      onClick={(event) => onToggle(event.currentTarget)}
      title={collapsed ? "展开这条回答" : "折叠收起这条回答"}
      className={cn(
        "inline-flex h-5 cursor-pointer items-center gap-1 rounded-md border px-1.5 text-[11px] font-medium transition-colors duration-150 select-none active:scale-[0.98]",
        collapsed
          ? "border-primary/25 bg-primary/10 text-foreground/90 hover:bg-primary/18"
          : "border-border/55 bg-muted/30 text-muted-foreground hover:border-border hover:bg-muted/65 hover:text-foreground",
      )}
    >
      {collapsed ? (
        <>
          <ChevronDownIcon className="size-3 shrink-0 text-primary" aria-hidden />
          <span>展开回答</span>
        </>
      ) : (
        <>
          <ChevronUpIcon className="size-3 shrink-0" aria-hidden />
          <span>收起回答</span>
        </>
      )}
    </button>
  );
}

export function AssistantTimelineRow({ row }: { row: Extract<TimelineRow, { kind: "message" }> }) {
  const ctx = use(TimelineRowCtx);
  const activity = use(TimelineRowActivityCtx);
  const gt = useGT();
  const isActivelyStreaming = Boolean(row.message.streaming) && activity.isWorking;
  // The timeline holds a streaming message's row while only its text grows.
  const liveText = useAssistantMessageText(
    row.message.streaming ? ctx.threadRef : null,
    row.projectedItem?.item.id,
  );
  const text = liveText ?? row.message.text;
  const readAloudId = `${ctx.routeThreadKey}:${row.message.id}`;
  const emptyResponse = !row.message.streaming && text.trim().length === 0;
  const messageText = emptyResponse && !row.suppressEmptyResponse ? gt`(empty response)` : text;
  const collapseThreadKey = resolveCollapseThreadKey(ctx);
  const collapseGroupId = row.collapseGroupId ?? row.message.id;
  const collapseState = useThreadResponseCollapseState(collapseThreadKey);
  const hasCollapsibleText = Boolean(text && text.trim().length > 0);
  const forceExpanded =
    Boolean(ctx.findActive) ||
    ctx.citationRequest?.citation.messageId === row.message.id ||
    ctx.citationRequest?.citation.messageId === collapseGroupId;
  const isCollapsed =
    hasCollapsibleText &&
    !forceExpanded &&
    isAssistantResponseCollapsed(
      collapseState,
      collapseGroupId,
      row.message.createdAt,
      isActivelyStreaming,
    );
  const collapsedSummary = isCollapsed ? summarizeCollapsedAssistantText(messageText) : null;

  return (
    <>
      <div className="relative min-w-0 px-1 py-0.5" data-collapse-group-id={collapseGroupId}>
        <MessageAuthorHeading>T3 Code</MessageAuthorHeading>
        {isCollapsed && collapsedSummary ? (
          <button
            type="button"
            data-assistant-collapsed-preview="true"
            onClick={(event) =>
              toggleCollapseGroupWithCenterScroll(
                collapseThreadKey,
                collapseGroupId,
                false,
                event.currentTarget,
                ctx.listRef,
              )
            }
            title="点击展开完整回答"
            className="my-0.5 flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-lg border border-border/65 bg-muted/30 px-2.5 py-1.5 text-left text-xs select-none transition-colors duration-150 hover:border-border hover:bg-muted/50"
          >
            <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
              {collapsedSummary.preview}
            </span>
            <span className="shrink-0 text-[11px] text-muted-foreground/75 tabular-nums">
              {collapsedSummary.countLabel}
            </span>
          </button>
        ) : (
          <div
            data-thread-find-text="true"
            ref={readAloudHighlightRoot(readAloudId)}
            onMouseMove={(event) => hoverReadAloudWord(readAloudId, event.nativeEvent)}
            onMouseLeave={() => clearReadAloudHover(readAloudId)}
            onClick={(event) => {
              const reading = jumpReadAloudOnClick(readAloudId, text, event.nativeEvent);
              if (reading)
                void reading.then(() => toastReadAloudError(readAloudId, gt`Could not read aloud`));
            }}
          >
            <AssistantCitationSource
              messageId={row.message.id}
              {...(ctx.threadRef ? { threadRef: ctx.threadRef } : {})}
              itemKey={row.id}
              request={ctx.citationRequest}
              listRef={ctx.listRef}
            >
              <ChatMarkdown
                text={messageText}
                // Adding offsets only at completion replaces static list HTML and clears selections.
                speechOffsets={ctx.readAloudEnabled && !emptyResponse}
                renderInsights
                previewMarkdownFences
                cwd={ctx.markdownCwd}
                agentDirectories={() => {
                  const { threadRef, markdownCwd } = ctx;
                  const reply = row.projectedItem;
                  if (!threadRef || !reply || !markdownCwd) return { worked: [] };
                  const items = readThreadTurnItems(threadRef);
                  const visited = agentWorkingDirectories(items, reply, markdownCwd);
                  return {
                    git: () =>
                      agentGitDirectories(items, reply, markdownCwd, [markdownCwd, ...visited]),
                    worked: [
                      () => visited,
                      async () =>
                        agentDelegateWorktrees(
                          items,
                          reply,
                          [markdownCwd, ...visited],
                          await readEnvironmentThreadsWithFamily(
                            threadRef.environmentId,
                            reply.sourceThreadId,
                          ),
                        ),
                    ],
                  };
                }}
                threadRef={ctx.threadRef ?? undefined}
                isStreaming={Boolean(row.message.streaming)}
                streamingId={row.message.id}
                lineBreaks={shouldPreserveAssistantLineBreaks(messageText)}
                skills={ctx.skills}
                headingLevelOffset={MESSAGE_HEADING_LEVEL}
                onUseArtifactTemplate={ctx.onUseArtifactTemplate}
                onRunShellCommand={ctx.onRunShellCommand}
                onImageExpand={ctx.onImageExpand}
                mediaSizes={row.message.mediaSizes}
              />
            </AssistantCitationSource>
          </div>
        )}
        {!row.showAssistantMeta &&
        !row.assistantMetaBelow &&
        row.projectedItem?.item.status === "interrupted" ? (
          <div className="mt-1.5 flex">
            <AssistantStatusBadge status="interrupted" />
          </div>
        ) : null}
        {row.showAssistantMeta ? (
          <AssistantMessageMeta
            className="mt-1.5"
            projectedItem={row.projectedItem}
            message={row.message}
            showCopyButton={row.showAssistantCopyButton}
            copyStreaming={row.assistantCopyStreaming}
            collapseGroupId={collapseGroupId}
            hasCollapseCompanionCards={row.hasCollapseCompanionCards}
          />
        ) : null}
      </div>
    </>
  );
}

/** A phone Home Screen widget an agent saved; only the mobile app can place it. */
export function HomeWidgetTimelineRow() {
  return (
    <div className="mx-1 flex items-center gap-3 rounded-xl border border-border bg-card px-3 py-2.5 text-sm">
      <LayoutGridIcon className="size-4 shrink-0 text-muted-foreground" />
      <div className="min-w-0">
        <p className="font-medium">
          <T>Home Screen widget</T>
        </p>
        <p className="text-muted-foreground text-xs">
          <T>
            Home Screen widgets aren't supported on this platform. The next version of the T3 Code
            phone app can add this widget.
          </T>
        </p>
      </div>
    </div>
  );
}

/** Text an agent sent with `send_to_user`, shown as its own words. */
export function SentMessageTimelineRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "sent-message" }>;
}) {
  const ctx = use(TimelineRowCtx);

  return (
    <div className="min-w-0 px-1 py-0.5">
      <MessageAuthorHeading>T3 Code</MessageAuthorHeading>
      {/* Sent messages have no message id; citations name their turn item instead. */}
      <AssistantCitationSource
        messageId={MessageId.make(row.id)}
        {...(ctx.threadRef ? { threadRef: ctx.threadRef } : {})}
        itemKey={row.id}
        request={ctx.citationRequest}
        listRef={ctx.listRef}
      >
        <ChatMarkdown
          text={row.text}
          previewMarkdownFences
          cwd={ctx.markdownCwd}
          threadRef={ctx.threadRef ?? undefined}
          lineBreaks={shouldPreserveAssistantLineBreaks(row.text)}
          skills={ctx.skills}
          headingLevelOffset={MESSAGE_HEADING_LEVEL}
          onUseArtifactTemplate={ctx.onUseArtifactTemplate}
          onRunShellCommand={ctx.onRunShellCommand}
          onImageExpand={ctx.onImageExpand}
        />
      </AssistantCitationSource>
    </div>
  );
}

function AssistantForkButton({
  projectedItem,
}: {
  readonly projectedItem: NonNullable<Extract<TimelineRow, { kind: "message" }>["projectedItem"]>;
}) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const [busy, setBusy] = useState(false);
  const support = useV2ItemSupport({
    environmentId: ctx.activeThreadEnvironmentId,
    sourceThreadId: projectedItem.sourceThreadId,
    sourceItemId: projectedItem.sourceItemId,
  });
  const canFork = canForkProjectedAssistantItem({
    projectedItem,
    capabilities: support.providerSession?.capabilities,
  });

  const onForkFromRun = ctx.onForkFromRun;
  if (!canFork || onForkFromRun === undefined || projectedItem.item.runId === null) return null;
  const runId = projectedItem.item.runId;

  return (
    <SharedTooltipTrigger
      render={
        <Button
          type="button"
          size="xs"
          variant="ghost"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            void onForkFromRun({ sourceThreadId: projectedItem.sourceThreadId, runId }).finally(
              () => setBusy(false),
            );
          }}
          aria-label={gt`Fork from this response`}
        />
      }
      label={
        <>
          <T>Fork from this response</T>
        </>
      }
    >
      <GitForkIcon className={cn("size-3", busy && "motion-safe:animate-pulse")} />
    </SharedTooltipTrigger>
  );
}

export function AssistantMetaTimelineRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "assistant-meta" }>;
}) {
  const collapseGroupId = row.collapseGroupId ?? row.message.id;
  return (
    <div className="px-1" data-collapse-group-id={collapseGroupId}>
      <AssistantMessageMeta
        className="mt-0.5"
        projectedItem={row.projectedItem}
        message={row.message}
        showCopyButton={row.showAssistantCopyButton}
        copyStreaming={row.assistantCopyStreaming}
        collapseGroupId={collapseGroupId}
        hasCollapseCompanionCards={row.hasCollapseCompanionCards}
        alwaysVisible
      />
    </div>
  );
}

function AssistantMessageMeta({
  className,
  projectedItem,
  message,
  showCopyButton,
  copyStreaming,
  alwaysVisible = false,
  collapseGroupId: collapseGroupIdProp,
  hasCollapseCompanionCards = false,
}: {
  className?: string;
  projectedItem?: Extract<TimelineRow, { kind: "message" }>["projectedItem"];
  message: ChatMessage;
  showCopyButton: boolean;
  copyStreaming: boolean;
  alwaysVisible?: boolean;
  collapseGroupId?: string | undefined;
  hasCollapseCompanionCards?: boolean | undefined;
}) {
  const ctx = use(TimelineRowCtx);
  const m = useMessages();
  const collapseThreadKey = resolveCollapseThreadKey(ctx);
  const collapseGroupId = collapseGroupIdProp ?? message.id;
  const collapseState = useThreadResponseCollapseState(collapseThreadKey);
  const isCollapseGroupOwner = collapseGroupId === message.id;
  const hasMetaCollapsibleText = Boolean(message.text && message.text.trim().length > 0);
  const canCollapse =
    isCollapseGroupOwner && (hasMetaCollapsibleText || Boolean(hasCollapseCompanionCards));
  const isMetaCollapsed =
    canCollapse &&
    !ctx.findActive &&
    ctx.citationRequest?.citation.messageId !== message.id &&
    ctx.citationRequest?.citation.messageId !== collapseGroupId &&
    isAssistantResponseCollapsed(
      collapseState,
      collapseGroupId,
      message.createdAt,
      Boolean(message.streaming),
    );

  return (
    <div
      className={cn(
        "flex items-center gap-2 text-xs tabular-nums transition-opacity duration-200",
        alwaysVisible || !message.streaming
          ? "opacity-95 hover:opacity-100"
          : "opacity-0 pointer-coarse:opacity-100 focus-within:opacity-100 group-hover/assistant:opacity-100 has-[[aria-describedby]]:opacity-100",
        className,
      )}
    >
      {projectedItem && projectedItem.item.status !== "completed" ? (
        <AssistantStatusBadge status={projectedItem.item.status} />
      ) : null}
      <AssistantCopyButton
        message={message}
        showCopyButton={showCopyButton}
        streaming={copyStreaming}
      />
      {projectedItem?.item.type === "assistant_message" ? (
        <AssistantForkButton projectedItem={projectedItem} />
      ) : null}
      {!message.streaming && projectedItem ? (
        <AssistantReplyButton message={message} itemId={projectedItem.sourceItemId} />
      ) : null}
      {!copyStreaming && message.text?.trim() && (
        <ReadAloudButton
          id={`${ctx.routeThreadKey}:${message.id}`}
          text={message.text}
          environmentId={ctx.activeThreadEnvironmentId}
          windowsDrivePaths={ctx.windowsDrivePaths}
        />
      )}
      {!message.streaming && (
        <SharedTooltipTrigger
          render={<p className="text-muted-foreground text-xs tabular-nums" />}
          label={formatChatTimestampTooltip(message.updatedAt, ctx.timestampFormat, m)}
        >
          {formatDayAwareTimestamp(message.updatedAt, ctx.timestampFormat, undefined, undefined, m)}
        </SharedTooltipTrigger>
      )}
      {!message.streaming && canCollapse ? (
        <ResponseCollapseToggleButton
          collapsed={isMetaCollapsed}
          onToggle={(triggerEl) =>
            toggleCollapseGroupWithCenterScroll(
              collapseThreadKey,
              collapseGroupId,
              !isMetaCollapsed,
              triggerEl,
              ctx.listRef,
            )
          }
        />
      ) : null}
    </div>
  );
}

function AssistantReplyButton({ message, itemId }: { message: ChatMessage; itemId: TurnItemId }) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const { threadRef, onReplyToResponse } = ctx;
  if (!threadRef || !onReplyToResponse || !message.text.trim()) return null;

  const reply = (ownerDocument: Document) => {
    // The meta row can sit below trailing tool rows, so the message may be virtualized away.
    const source = [
      ...ownerDocument.querySelectorAll<HTMLElement>("[data-assistant-citation-source]"),
    ].find(
      (element) =>
        element.dataset.assistantCitationSource === message.id &&
        element.dataset.assistantCitationThread === threadRef.threadId &&
        element.dataset.assistantCitationEnvironment === threadRef.environmentId,
    );
    const opening = captureAssistantMessageOpening(source ?? null, message.text);
    if (!opening) return;
    onReplyToResponse(
      responseContextRecord({
        citation: { version: 1, ...threadRef, messageId: message.id, ...opening },
        itemId,
        subagents: readResponseSubagents(threadRef, itemId),
      }),
    );
  };

  return (
    <SharedTooltipTrigger
      render={
        <Button
          type="button"
          size="xs"
          variant="ghost-muted"
          onClick={(event) => reply(event.currentTarget.ownerDocument)}
          aria-label={gt`Reply to this response`}
        />
      }
      label={
        <>
          <T>Reply to this response</T>
        </>
      }
    >
      <ReplyIcon className="size-3" />
    </SharedTooltipTrigger>
  );
}

function AssistantStatusBadge({ status }: { status: string }) {
  return (
    <span className="rounded-full border border-border/70 px-1.5 py-0.5 font-mono text-3xs text-muted-foreground">
      {status}
    </span>
  );
}

function AssistantCopyButton({
  message,
  showCopyButton,
  streaming,
}: {
  message: ChatMessage;
  showCopyButton: boolean;
  streaming: boolean;
}) {
  const assistantCopyState = resolveAssistantMessageCopyState({
    text: message.text ?? null,
    showCopyButton,
    streaming,
  });

  if (!assistantCopyState.visible) {
    return null;
  }

  return <MessageCopyButton text={assistantCopyState.text ?? ""} variant="ghost" />;
}

export function ProposedPlanTimelineRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "proposed-plan" }>;
}) {
  const ctx = use(TimelineRowCtx);
  const collapseThreadKey = resolveCollapseThreadKey(ctx);
  const collapseGroupId = row.collapseGroupId ?? row.id;
  const collapseState = useThreadResponseCollapseState(collapseThreadKey);
  const forceExpanded =
    Boolean(ctx.findActive) ||
    ctx.citationRequest?.citation.messageId === row.id ||
    ctx.citationRequest?.citation.messageId === collapseGroupId;
  const isCollapsed =
    !forceExpanded &&
    isAssistantResponseCollapsed(
      collapseState,
      collapseGroupId,
      row.createdAt,
      Boolean(row.collapseStreaming),
    );
  const planSummary = isCollapsed
    ? summarizeProposedPlanTitle(row.proposedPlan.planMarkdown)
    : null;

  return (
    <div className="min-w-0 px-1 py-0.5" data-collapse-group-id={collapseGroupId}>
      {isCollapsed && planSummary ? (
        <button
          type="button"
          data-card-collapsed-preview="proposed-plan"
          onClick={(event) =>
            toggleCollapseGroupWithCenterScroll(
              collapseThreadKey,
              collapseGroupId,
              false,
              event.currentTarget,
              ctx.listRef,
            )
          }
          title="点击展开方案卡片与本轮回答"
          className="my-0.5 flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-lg border border-border/65 bg-muted/30 px-2.5 py-1.5 text-left text-xs select-none transition-colors duration-150 hover:border-border hover:bg-muted/50"
        >
          <FileTextIcon className="size-3.5 shrink-0 text-primary" aria-hidden />
          <span className="shrink-0 rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">
            方案卡片
          </span>
          <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
            {planSummary.title}
          </span>
          <span className="shrink-0 text-[11px] text-muted-foreground/75 tabular-nums">
            {planSummary.countLabel}
          </span>
        </button>
      ) : (
        <ProposedPlanCard
          planMarkdown={row.proposedPlan.planMarkdown}
          environmentId={ctx.activeThreadEnvironmentId}
          threadRef={ctx.threadRef ?? undefined}
          cwd={ctx.markdownCwd}
          workspaceRoot={ctx.workspaceRoot}
          findActive={ctx.findActive}
          citationSource={{
            messageId: MessageId.make(row.id),
            ...(ctx.threadRef ? { threadRef: ctx.threadRef } : {}),
            itemKey: row.id,
            request: ctx.citationRequest,
            listRef: ctx.listRef,
          }}
        />
      )}
      {row.collapseStandalone && !row.collapseStreaming ? (
        <div className="mt-1.5 flex items-center gap-2">
          <ResponseCollapseToggleButton
            collapsed={isCollapsed}
            onToggle={(triggerEl) =>
              toggleCollapseGroupWithCenterScroll(
                collapseThreadKey,
                collapseGroupId,
                !isCollapsed,
                triggerEl,
                ctx.listRef,
              )
            }
          />
        </div>
      ) : null}
    </div>
  );
}

export function HtmlRenderTimelineRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "html-render" }>;
}) {
  const ctx = use(TimelineRowCtx);
  const active = use(ThreadFindTimelineContext)?.activeFindMatch?.entryId === row.id;
  const { onAppFullscreenChange } = ctx;
  const onFullscreenChange = (fullscreen: boolean) => onAppFullscreenChange(row.id, fullscreen);
  const { threadRef } = ctx;
  const selectionAction = (action: typeof ctx.onCiteAssistantText) =>
    threadRef && action
      ? (text: string) => action(htmlRenderCitation(threadRef, row.id, text))
      : undefined;

  const collapseThreadKey = resolveCollapseThreadKey(ctx);
  const collapseGroupId = row.collapseGroupId ?? row.id;
  const collapseState = useThreadResponseCollapseState(collapseThreadKey);
  const forceExpanded =
    Boolean(ctx.findActive) ||
    ctx.citationRequest?.citation.messageId === row.id ||
    ctx.citationRequest?.citation.messageId === collapseGroupId;
  const isCollapsed =
    !forceExpanded &&
    isAssistantResponseCollapsed(
      collapseState,
      collapseGroupId,
      row.createdAt,
      Boolean(row.collapseStreaming),
    );
  const previewTitle = row.htmlRender.title.trim() || "可视化预览";

  if (isCollapsed) {
    return (
      <div className="min-w-0 px-1 py-0.5" data-collapse-group-id={collapseGroupId}>
        <button
          type="button"
          data-card-collapsed-preview="html-render"
          onClick={(event) =>
            toggleCollapseGroupWithCenterScroll(
              collapseThreadKey,
              collapseGroupId,
              false,
              event.currentTarget,
              ctx.listRef,
            )
          }
          title="点击展开可视化预览与本轮回答"
          className="my-0.5 flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-lg border border-border/65 bg-muted/30 px-2.5 py-1.5 text-left text-xs select-none transition-colors duration-150 hover:border-border hover:bg-muted/50"
        >
          <LayoutGridIcon className="size-3.5 shrink-0 text-primary" aria-hidden />
          <span className="shrink-0 rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">
            HTML 预览
          </span>
          <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
            {previewTitle}
          </span>
          <span className="shrink-0 text-[11px] text-muted-foreground/75">已折叠</span>
        </button>
        {row.collapseStandalone && !row.collapseStreaming ? (
          <div className="mt-1.5 flex items-center gap-2">
            <ResponseCollapseToggleButton
              collapsed
              onToggle={(triggerEl) =>
                toggleCollapseGroupWithCenterScroll(
                  collapseThreadKey,
                  collapseGroupId,
                  false,
                  triggerEl,
                  ctx.listRef,
                )
              }
            />
          </div>
        ) : null}
      </div>
    );
  }

  if (ctx.renderHtmlRender) {
    return (
      <div className="min-w-0 px-1" data-collapse-group-id={collapseGroupId}>
        {ctx.renderHtmlRender(row)}
        {row.collapseStandalone && !row.collapseStreaming ? (
          <div className="mt-1.5 flex items-center gap-2">
            <ResponseCollapseToggleButton
              collapsed={false}
              onToggle={(triggerEl) =>
                toggleCollapseGroupWithCenterScroll(
                  collapseThreadKey,
                  collapseGroupId,
                  true,
                  triggerEl,
                  ctx.listRef,
                )
              }
            />
          </div>
        ) : null}
      </div>
    );
  }
  return (
    <div className="html-preview-lane min-w-0 px-1" data-collapse-group-id={collapseGroupId}>
      <div className="relative">
        <AssistantCitationSource
          messageId={MessageId.make(row.id)}
          itemKey={row.id}
          {...(ctx.threadRef ? { threadRef: ctx.threadRef } : {})}
          request={ctx.citationRequest}
          listRef={ctx.listRef}
          textInFrame
        >
          <HtmlRenderFrame
            onCite={selectionAction(ctx.onCiteAssistantText)}
            onAskInSideChat={selectionAction(ctx.onAskAssistantTextInSideChat)}
            key={row.htmlRender.attachmentId}
            environmentId={ctx.activeThreadEnvironmentId}
            htmlRender={row.htmlRender}
            threadRef={ctx.threadRef ?? undefined}
            onFullscreenChange={onFullscreenChange}
          />
        </AssistantCitationSource>
        {/* The highlight observer needs a data-thread-find-text node to notice this row mounting. */}
        <span
          aria-hidden
          data-thread-find-text
          data-thread-find-visual
          className={cn(
            "pointer-events-none absolute inset-0 rounded-md",
            active &&
              "outline-2 outline-(color:--app-theme-search-match-active-background,oklch(0.774202_0.151946_74.331))",
          )}
        />
      </div>
      {row.collapseStandalone && !row.collapseStreaming ? (
        <div className="mt-1.5 flex items-center gap-2">
          <ResponseCollapseToggleButton
            collapsed={false}
            onToggle={(triggerEl) =>
              toggleCollapseGroupWithCenterScroll(
                collapseThreadKey,
                collapseGroupId,
                true,
                triggerEl,
                ctx.listRef,
              )
            }
          />
        </div>
      ) : null}
    </div>
  );
}

export function McpAppTimelineRow({ row }: { row: Extract<TimelineRow, { kind: "mcp-app" }> }) {
  const ctx = use(TimelineRowCtx);
  const { awaitingUser } = use(TimelineRowActivityCtx);
  const collapseThreadKey = resolveCollapseThreadKey(ctx);
  const collapseGroupId = row.collapseGroupId ?? row.id;
  const collapseState = useThreadResponseCollapseState(collapseThreadKey);
  const forceExpanded =
    Boolean(ctx.findActive) ||
    ctx.citationRequest?.citation.messageId === row.id ||
    ctx.citationRequest?.citation.messageId === collapseGroupId;
  const isCollapsed =
    !forceExpanded &&
    isAssistantResponseCollapsed(
      collapseState,
      collapseGroupId,
      row.createdAt,
      Boolean(row.collapseStreaming),
    );
  const appLabel = `${row.mcpApp.server} · ${row.mcpApp.tool}`;

  return (
    <div className="min-w-0 px-1" data-collapse-group-id={collapseGroupId}>
      {isCollapsed ? (
        <button
          type="button"
          data-card-collapsed-preview="mcp-app"
          onClick={(event) =>
            toggleCollapseGroupWithCenterScroll(
              collapseThreadKey,
              collapseGroupId,
              false,
              event.currentTarget,
              ctx.listRef,
            )
          }
          title="点击展开交互卡片与本轮回答"
          className="my-0.5 flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-lg border border-border/65 bg-muted/30 px-2.5 py-1.5 text-left text-xs select-none transition-colors duration-150 hover:border-border hover:bg-muted/50"
        >
          <LayoutGridIcon className="size-3.5 shrink-0 text-primary" aria-hidden />
          <span className="shrink-0 rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">
            交互卡片
          </span>
          <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{appLabel}</span>
          <span className="shrink-0 text-[11px] text-muted-foreground/75">已折叠</span>
        </button>
      ) : (
        <McpAppFrame
          key={row.mcpApp.attachmentId}
          environmentId={ctx.activeThreadEnvironmentId}
          threadId={row.sourceThreadId}
          conversationThreadId={ctx.threadRef?.threadId ?? row.sourceThreadId}
          itemId={row.itemId}
          revision={row.revision}
          app={row.mcpApp}
          onSendMessage={ctx.onSendAppMessage}
          awaitingUser={awaitingUser}
          onFullscreenChange={(fullscreen) => ctx.onAppFullscreenChange(row.id, fullscreen)}
        />
      )}
      {row.collapseStandalone && !row.collapseStreaming ? (
        <div className="mt-1.5 flex items-center gap-2">
          <ResponseCollapseToggleButton
            collapsed={isCollapsed}
            onToggle={(triggerEl) =>
              toggleCollapseGroupWithCenterScroll(
                collapseThreadKey,
                collapseGroupId,
                !isCollapsed,
                triggerEl,
                ctx.listRef,
              )
            }
          />
        </div>
      ) : null}
    </div>
  );
}
