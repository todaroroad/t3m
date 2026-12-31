import type { RefObject } from "react";
import { observeResize } from "~/lib/observeResize";
import { setAssistantResponseCollapsed } from "../sidebar/t3mSidebarUiState";
import {
  computeCollapseCenterScrollTop,
  computeQuestionAnchorCenterScrollTop,
  findCollapseGroupRowIndices,
  type CollapseGroupRowIndices,
  type CollapseGroupRowLike,
} from "./responseCollapse.logic";

export interface CollapseScrollListLike {
  readonly getScrollableNode: () => HTMLElement | null;
  readonly cancelScroll: () => void;
  readonly getState?: () => {
    readonly data?: ReadonlyArray<CollapseGroupRowLike> | undefined;
    readonly elementAtIndex?: (index: number) => HTMLElement | undefined;
  };
  readonly scrollToIndex?: (params: {
    readonly index: number;
    readonly viewPosition?: number | undefined;
    readonly viewOffset?: number | undefined;
    readonly animated?: boolean | undefined;
  }) => Promise<void> | void;
  readonly scrollToOffset?: (params: {
    readonly offset: number;
    readonly animated?: boolean | undefined;
  }) => Promise<void> | void;
}

const MAX_SETTLE_FRAMES = 45;
const REQUIRED_STABLE_FRAMES = 3;
const SETTLE_TOLERANCE_PX = 1.5;
const POST_SETTLE_GUARD_MS = 280;
const POST_SETTLE_TOLERANCE_PX = 2;

const USER_SCROLL_KEYS = new Set([
  "ArrowUp",
  "ArrowDown",
  "PageUp",
  "PageDown",
  "Home",
  "End",
  " ",
]);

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

function queryCollapseGroupNodes(
  scroller: HTMLElement,
  collapseGroupId: string,
  triggerEl: HTMLElement | null,
): HTMLElement[] {
  const escaped = CSS.escape(collapseGroupId);
  let groupNodes = Array.from(
    scroller.querySelectorAll<HTMLElement>(`[data-collapse-group-id="${escaped}"]`),
  );
  if (groupNodes.length === 0) {
    groupNodes = Array.from(
      scroller.querySelectorAll<HTMLElement>(`[data-message-id="${escaped}"]`),
    );
  }
  if (
    groupNodes.length === 0 &&
    triggerEl &&
    triggerEl.isConnected &&
    scroller.contains(triggerEl)
  ) {
    groupNodes = [triggerEl];
  }
  return groupNodes;
}

function queryQuestionAnchorNode(
  scroller: HTMLElement,
  indices: CollapseGroupRowIndices | null,
  list?: CollapseScrollListLike | null,
): HTMLElement | null {
  if (!indices || indices.questionRowIndex === null) return null;
  if (indices.questionRowId) {
    const byRowId = scroller.querySelector<HTMLElement>(
      `[data-timeline-row-id="${CSS.escape(indices.questionRowId)}"]`,
    );
    if (byRowId) return byRowId;
  }
  if (indices.questionMessageId) {
    const byMsgId = scroller.querySelector<HTMLElement>(
      `[data-message-id="${CSS.escape(indices.questionMessageId)}"]`,
    );
    if (byMsgId) return byMsgId;
  }
  return list?.getState?.()?.elementAtIndex?.(indices.questionRowIndex) ?? null;
}

function queryPrecedingUserNodeFromDom(
  scroller: HTMLElement,
  collapseGroupId: string,
  triggerEl: HTMLElement | null,
): HTMLElement | null {
  const groupNodes = queryCollapseGroupNodes(scroller, collapseGroupId, triggerEl);
  const firstGroupNode = groupNodes[0];
  if (!firstGroupNode) return null;
  const userNodes = Array.from(
    scroller.querySelectorAll<HTMLElement>('[data-message-role="user"]'),
  );
  let preceding: HTMLElement | null = null;
  for (const userNode of userNodes) {
    if (
      (userNode.compareDocumentPosition(firstGroupNode) & Node.DOCUMENT_POSITION_FOLLOWING) !==
      0
    ) {
      preceding = userNode;
    }
  }
  return preceding;
}

function computeTargetTopFromDom(
  scroller: HTMLElement,
  collapseGroupId: string,
  nextCollapsed: boolean,
  triggerEl: HTMLElement | null,
  indices: CollapseGroupRowIndices | null,
  list?: CollapseScrollListLike | null,
): number | null {
  if (scroller.scrollHeight <= scroller.clientHeight + 1) return null;
  const scrollerRect = scroller.getBoundingClientRect();

  // Primary anchor: center the user's question bubble as the stable turn divider.
  const questionNode =
    indices !== null
      ? queryQuestionAnchorNode(scroller, indices, list)
      : queryPrecedingUserNodeFromDom(scroller, collapseGroupId, triggerEl);
  if (questionNode) {
    const qRect = questionNode.getBoundingClientRect();
    if (qRect.height > 0) {
      let collapsedGroupBottom: number | undefined;
      if (nextCollapsed) {
        const groupRects = queryCollapseGroupNodes(scroller, collapseGroupId, triggerEl)
          .map((node) => node.getBoundingClientRect())
          .filter((rect) => rect.height > 0);
        if (groupRects.length > 0) {
          collapsedGroupBottom = Math.max(...groupRects.map((rect) => rect.bottom));
        }
      }
      return computeQuestionAnchorCenterScrollTop({
        questionTop: qRect.top,
        questionBottom: qRect.bottom,
        ...(collapsedGroupBottom === undefined ? {} : { collapsedGroupBottom }),
        scrollerTop: scrollerRect.top,
        scrollerHeight: scrollerRect.height,
        scrollTop: scroller.scrollTop,
        scrollHeight: scroller.scrollHeight,
        clientHeight: scroller.clientHeight,
      });
    }
  }

  // If LegendList knows a preceding user question exists but it isn't mounted yet, return null
  // so the settle loop pulls that question row into the draw buffer via scrollToIndex first.
  if (indices !== null && indices.questionRowIndex !== null) {
    return null;
  }

  // Fallback when no preceding user question exists (e.g. opening system/scheduled reply).
  const groupNodes = queryCollapseGroupNodes(scroller, collapseGroupId, triggerEl);
  const rects = groupNodes
    .map((node) => node.getBoundingClientRect())
    .filter((rect) => rect.height > 0);
  if (rects.length === 0) return null;

  const groupTop = Math.min(...rects.map((rect) => rect.top));
  const groupBottom = Math.max(...rects.map((rect) => rect.bottom));
  return computeCollapseCenterScrollTop({
    nextCollapsed,
    groupTop,
    groupBottom,
    scrollerTop: scrollerRect.top,
    scrollerHeight: scrollerRect.height,
    scrollTop: scroller.scrollTop,
    scrollHeight: scroller.scrollHeight,
    clientHeight: scroller.clientHeight,
  });
}

function readGroupIndices(
  list: CollapseScrollListLike,
  collapseGroupId: string,
): CollapseGroupRowIndices | null {
  const data = list.getState?.()?.data;
  if (!Array.isArray(data) || data.length === 0) return null;
  return findCollapseGroupRowIndices(data, collapseGroupId);
}

/**
 * Toggles a collapse group and centers its preceding user question bubble (falling back to the
 * reply itself when no question precedes it), settling through LegendList until virtualized
 * measurements stabilize and yielding immediately to any user scroll gesture.
 */
export function toggleCollapseGroupWithCenterScroll(
  threadKey: string,
  collapseGroupId: string,
  nextCollapsed: boolean,
  triggerEl: HTMLElement | null,
  listRef?: RefObject<CollapseScrollListLike | null>,
): void {
  cancelPendingCollapseScroll?.();
  cancelPendingCollapseScroll = null;

  setAssistantResponseCollapsed(threadKey, collapseGroupId, nextCollapsed);

  if (typeof window === "undefined" || typeof document === "undefined") return;

  let cancelled = false;
  let rafId: number | null = null;
  let guardTimerId: number | null = null;
  let stopObservingResize: (() => void) | null = null;
  let attachedScroller: HTMLElement | null = null;

  const detachInteractionListeners = () => {
    if (!attachedScroller) return;
    const scroller = attachedScroller;
    const ownerWindow = scroller.ownerDocument.defaultView ?? window;
    scroller.removeEventListener("wheel", cancel);
    scroller.removeEventListener("touchstart", cancel);
    scroller.removeEventListener("pointerdown", cancel);
    ownerWindow.removeEventListener("keydown", handleKeyDown, true);
    attachedScroller = null;
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    if (USER_SCROLL_KEYS.has(event.key)) {
      cancel();
    }
  };

  const cancel = () => {
    if (cancelled) return;
    cancelled = true;
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (guardTimerId !== null) {
      window.clearTimeout(guardTimerId);
      guardTimerId = null;
    }
    stopObservingResize?.();
    stopObservingResize = null;
    detachInteractionListeners();
    if (cancelPendingCollapseScroll === cancel) {
      cancelPendingCollapseScroll = null;
    }
  };

  const attachInteractionListeners = (scroller: HTMLElement) => {
    if (attachedScroller === scroller) return;
    detachInteractionListeners();
    attachedScroller = scroller;
    const ownerWindow = scroller.ownerDocument.defaultView ?? window;
    scroller.addEventListener("wheel", cancel, { passive: true });
    scroller.addEventListener("touchstart", cancel, { passive: true });
    scroller.addEventListener("pointerdown", cancel, { passive: true });
    ownerWindow.addEventListener("keydown", handleKeyDown, true);
  };

  cancelPendingCollapseScroll = cancel;

  const list = listRef?.current ?? null;
  const hasLegendScrollApi =
    list !== null &&
    typeof list.scrollToOffset === "function" &&
    typeof list.scrollToIndex === "function";

  if (!hasLegendScrollApi) {
    // Non-LegendList scrollable container fallback (plain div / standalone preview tests).
    rafId = requestAnimationFrame(() => {
      rafId = null;
      if (cancelled) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        if (cancelled) return;
        const scroller = list?.getScrollableNode() ?? findScrollableAncestor(triggerEl);
        if (!scroller || !scroller.isConnected) {
          cancel();
          return;
        }
        const targetTop = computeTargetTopFromDom(
          scroller,
          collapseGroupId,
          nextCollapsed,
          triggerEl,
          null,
          list,
        );
        if (targetTop === null) {
          cancel();
          return;
        }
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
        cancel();
      });
    });
    return;
  }

  // Release any active end-following or prior imperative scroll immediately before React paints.
  list.cancelScroll();

  let frames = 0;
  let stableFrames = 0;
  let lastScrollHeight = -1;

  const startPostSettleResizeGuard = (scroller: HTMLElement) => {
    if (cancelled) {
      cancel();
      return;
    }
    const content = scroller.firstElementChild;
    if (!content) {
      cancel();
      return;
    }
    let guardScheduled = false;
    stopObservingResize = observeResize(content, () => {
      if (cancelled || guardScheduled) return;
      guardScheduled = true;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        guardScheduled = false;
        if (cancelled || !scroller.isConnected) {
          cancel();
          return;
        }
        const indices = readGroupIndices(list, collapseGroupId);
        const nextTarget = computeTargetTopFromDom(
          scroller,
          collapseGroupId,
          nextCollapsed,
          triggerEl,
          indices,
          list,
        );
        if (nextTarget === null) return;
        if (Math.abs(scroller.scrollTop - nextTarget) > POST_SETTLE_TOLERANCE_PX) {
          void list.scrollToOffset?.({ offset: nextTarget, animated: false });
        }
      });
    });
    guardTimerId = window.setTimeout(() => {
      guardTimerId = null;
      cancel();
    }, POST_SETTLE_GUARD_MS);
  };

  const reconcile = () => {
    rafId = null;
    if (cancelled) return;
    const scroller = list.getScrollableNode() ?? findScrollableAncestor(triggerEl);
    if (!scroller || !scroller.isConnected) {
      cancel();
      return;
    }
    attachInteractionListeners(scroller);

    frames += 1;
    if (frames > MAX_SETTLE_FRAMES) {
      startPostSettleResizeGuard(scroller);
      return;
    }

    const indices = readGroupIndices(list, collapseGroupId);
    const listState = list.getState?.();

    // When no preceding user question exists and we are expanding a multi-row group, ensure its
    // first row is mounted so fallback start-edge anchoring measures the real start of the reply.
    if (
      !nextCollapsed &&
      indices !== null &&
      indices.questionRowIndex === null &&
      indices.firstIndex !== indices.lastIndex &&
      listState?.elementAtIndex &&
      !listState.elementAtIndex(indices.firstIndex)
    ) {
      stableFrames = 0;
      lastScrollHeight = scroller.scrollHeight;
      void list.scrollToIndex?.({
        index: indices.firstIndex,
        viewPosition: 0.5,
        animated: false,
      });
      rafId = requestAnimationFrame(reconcile);
      return;
    }

    const targetTop = computeTargetTopFromDom(
      scroller,
      collapseGroupId,
      nextCollapsed,
      triggerEl,
      indices,
      list,
    );
    if (targetTop === null) {
      if (scroller.scrollHeight <= scroller.clientHeight + 1) {
        cancel();
        return;
      }
      // Target row (preceding user question or collapsed reply) is currently outside the draw buffer.
      if (indices !== null) {
        const anchorIndex =
          indices.questionRowIndex ?? (nextCollapsed ? indices.lastIndex : indices.firstIndex);
        stableFrames = 0;
        lastScrollHeight = scroller.scrollHeight;
        void list.scrollToIndex?.({
          index: anchorIndex,
          viewPosition: 0.5,
          animated: false,
        });
        rafId = requestAnimationFrame(reconcile);
        return;
      }
      cancel();
      return;
    }

    const heightChanged = lastScrollHeight !== -1 && lastScrollHeight !== scroller.scrollHeight;
    lastScrollHeight = scroller.scrollHeight;

    if (Math.abs(scroller.scrollTop - targetTop) > SETTLE_TOLERANCE_PX) {
      stableFrames = 0;
      void list.scrollToOffset?.({ offset: targetTop, animated: false });
      rafId = requestAnimationFrame(reconcile);
      return;
    }

    if (heightChanged) {
      stableFrames = 0;
      rafId = requestAnimationFrame(reconcile);
      return;
    }

    stableFrames += 1;
    if (stableFrames >= REQUIRED_STABLE_FRAMES) {
      startPostSettleResizeGuard(scroller);
      return;
    }

    rafId = requestAnimationFrame(reconcile);
  };

  // Start after one frame so React commits the collapsed/expanded row DOM first.
  rafId = requestAnimationFrame(reconcile);
}
