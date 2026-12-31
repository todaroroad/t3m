import { useRef } from "react";

import { observeResize } from "~/lib/observeResize";

import {
  filterVisibleThreadListThreads,
  type VisibleThreadListThread,
} from "@t3tools/client-runtime/state/thread-list";
import { readSidebarNoAutoLocate } from "~/t3m/sidebar/t3mSidebarUiState";

// AppSidebarLayout owns this so drawer and Settings remounts preserve the chosen project scope.
// Only route changes may widen that scope; scroll position is lost on remount.
// Leaving Settings commits the router's location before its matches, briefly hiding thread params.
// Ignore null keys so the same thread does not look new during that gap.
export interface SidebarRouteReveal {
  observedKey: string | null;
  pendingKey: string | null;
  // A draft's first send names its thread without navigating; the user is not looking for it.
  pendingInPlace?: boolean;
  // A direct click on a visible sidebar card (e.g. 最近使用 / 待编辑 / 置顶) must not scroll
  // to or expand a duplicate card in a lower collapsible section.
  suppressScrollForKey?: string | null;
  // A departure advance (settle / snooze / archive / delete / send-next) keeps the sidebar
  // viewport steady when the target row is already visible, and scrolls gently (`nearest`) otherwise.
  preserveVisibleScrollForKey?: string | null;
}

function pendingSidebarRouteReveal(
  reveal: SidebarRouteReveal,
  routeKey: string | null,
  inPlace = false,
): string | null {
  if (routeKey === null) return null;
  if (reveal.observedKey !== routeKey) {
    reveal.observedKey = routeKey;
    reveal.pendingKey = routeKey;
    reveal.pendingInPlace = inPlace;
  }
  return reveal.pendingKey;
}

export function completeSidebarRouteReveal(reveal: SidebarRouteReveal): void {
  reveal.pendingKey = null;
}

export function setSidebarPreserveVisibleScroll(
  reveal: SidebarRouteReveal,
  rowKey: string | null,
): void {
  reveal.preserveVisibleScrollForKey = rowKey;
}

function consumeSidebarPreserveVisibleScroll(reveal: SidebarRouteReveal, rowKey: string): boolean {
  if (reveal.preserveVisibleScrollForKey !== rowKey) return false;
  reveal.preserveVisibleScrollForKey = null;
  return true;
}

// Each route change and each mount scroll to the open thread once. Render records
// the route, so a thread left before its row mounted still counts as a change.
// The row can mount after the route, once its shells arrive, so its ref scrolls.
export function useActiveRowReveal(
  reveal: SidebarRouteReveal,
  routeKey: string | null,
  inPlace = false,
) {
  const mountRevealOwed = useRef(true);
  pendingSidebarRouteReveal(reveal, routeKey, inPlace);
  if (routeKey !== null && reveal.suppressScrollForKey === routeKey) {
    completeSidebarRouteReveal(reveal);
    mountRevealOwed.current = false;
  }
  // Returns a ref cleanup while it waits on a hidden row, so an unmount releases the wait.
  const revealRow = (row: HTMLElement | null, rowKey: string): (() => void) | undefined => {
    if (row === null) return undefined;
    if (reveal.suppressScrollForKey === rowKey || readSidebarNoAutoLocate()) {
      completeSidebarRouteReveal(reveal);
      consumeSidebarPreserveVisibleScroll(reveal, rowKey);
      mountRevealOwed.current = false;
      return undefined;
    }
    if (reveal.pendingKey !== rowKey && !mountRevealOwed.current) return undefined;
    const revealInPlace = reveal.pendingKey === rowKey && reveal.pendingInPlace === true;
    // A row under the pointer was just clicked, so it is in view. Both cases skip the scroll,
    // so settle them before measuring: this runs mid-commit, where a measure forces layout.
    if (revealInPlace || row.matches(":hover")) {
      completeSidebarRouteReveal(reveal);
      mountRevealOwed.current = false;
      return undefined;
    }
    let frameId: number | null = null;
    let stopWaiting: (() => void) | null = null;
    const cancel = () => {
      if (frameId !== null) {
        cancelAnimationFrame(frameId);
        frameId = null;
      }
      stopWaiting?.();
      stopWaiting = null;
    };
    const attemptReveal = () => {
      frameId = null;
      if (!row.isConnected) return;
      if (reveal.pendingKey !== rowKey && !mountRevealOwed.current) return;
      if (readSidebarNoAutoLocate() || row.matches(":hover")) {
        completeSidebarRouteReveal(reveal);
        consumeSidebarPreserveVisibleScroll(reveal, rowKey);
        mountRevealOwed.current = false;
        return;
      }
      // The closed narrow sheet keeps rows mounted but hidden, and opening it does not
      // re-render them, so wait for the row's outer box (outside content-visibility:auto
      // skipped descendants) to appear before spending the reveal.
      if (row.getClientRects().length === 0) {
        const observedBox = row.closest<HTMLElement>("[data-thread-item], li") ?? row;
        const observedTargets = observedBox === row ? row : [observedBox, row];
        stopWaiting = observeResize(observedTargets, (entries) => {
          if (!entries.some((e) => e.contentRect.width > 0 || e.contentRect.height > 0)) return;
          if (row.getClientRects().length === 0) return;
          stopWaiting?.();
          stopWaiting = null;
          frameId = requestAnimationFrame(attemptReveal);
        });
        return;
      }
      completeSidebarRouteReveal(reveal);
      mountRevealOwed.current = false;
      if (consumeSidebarPreserveVisibleScroll(reveal, rowKey)) {
        const scroller =
          row.closest<HTMLElement>('[data-slot="scroll-area-viewport"]') ??
          row.closest<HTMLElement>("ul");
        if (scroller) {
          const vpRect = scroller.getBoundingClientRect();
          const rowRect = row.getBoundingClientRect();
          if (rowRect.top >= vpRect.top - 1 && rowRect.bottom <= vpRect.bottom + 1) {
            return;
          }
        }
        row.scrollIntoView({ block: "nearest" });
        return;
      }
      // Keyboard activation or external route transitions can land on rows below content-visibility:auto
      // cards whose intrinsic height is 1 line shorter than their painted 2-line height; center and re-verify
      // one frame after neighbor rows materialize.
      row.scrollIntoView({ block: "center" });
      frameId = requestAnimationFrame(() => {
        frameId = null;
        if (!row.isConnected) return;
        const scroller = row.closest<HTMLElement>('[data-slot="scroll-area-viewport"]');
        if (!scroller) return;
        const vpRect = scroller.getBoundingClientRect();
        const rowRect = row.getBoundingClientRect();
        if (rowRect.top < vpRect.top + 8 || rowRect.bottom > vpRect.bottom - 8) {
          row.scrollIntoView({ block: "center" });
        }
      });
    };
    // Defer out of React's commit phase so layout runs once before paint rather than forcing
    // a synchronous reflow mid-commit, while still revealing content-visibility:auto rows.
    frameId = requestAnimationFrame(attemptReveal);
    return cancel;
  };
  return revealRow;
}

type RevealableThread = VisibleThreadListThread;

// Render records the route before deciding, so the first render of a new route
// already widens the scope. Only a route reveal widens: the once-per-mount
// scroll never changes a scope the user chose.
export function resolveSidebarRouteReveal<T extends RevealableThread>(input: {
  readonly reveal: SidebarRouteReveal;
  readonly routeKey: string | null;
  readonly routeKeyInPlace: boolean;
  readonly isSearching: boolean;
  readonly scopedProjectKeys: ReadonlySet<string> | null;
  readonly delegatedUnderParent: ReadonlySet<string>;
  readonly findThread: (key: string) => T | undefined;
}): { readonly pendingKey: string | null; readonly hiddenThread: T | null } {
  const { reveal, routeKey, isSearching, scopedProjectKeys, delegatedUnderParent, findThread } =
    input;
  const pendingKey = pendingSidebarRouteReveal(reveal, routeKey, input.routeKeyInPlace);
  // Search results replace the thread list; the reveal waits for it to return.
  const thread = pendingKey === null || isSearching ? undefined : findThread(pendingKey);
  const hiddenByScope =
    thread !== undefined &&
    scopedProjectKeys !== null &&
    filterVisibleThreadListThreads([thread], { scopedProjectKeys, delegatedUnderParent }).length ===
      0 &&
    filterVisibleThreadListThreads([thread], { delegatedUnderParent }).length === 1;
  return { pendingKey, hiddenThread: hiddenByScope ? thread : null };
}
