export type ThreadDepartureAction = "settle" | "snooze" | "archive" | "delete" | "send-next";

export interface SidebarNavigationSections {
  /** Non-null when viewing a custom favorite folder; contains live non-archived keys in folder order. */
  readonly favoriteKeys: readonly string[] | null;
  /** Actively running threads whose canonical home is the Working shelf (not mirrored from Pinned/Active). */
  readonly workingOnlyKeys: readonly string[];
  /** Visible pinned thread keys (empty when the Pinned section is collapsed). */
  readonly pinnedKeys: readonly string[];
  /** Visible active/recent thread keys (or flattened visible project folder keys in boring mode). */
  readonly activeKeys: readonly string[];
  /** Visible snoozed thread keys. */
  readonly snoozedKeys: readonly string[];
  /** Visible settled thread keys. */
  readonly settledKeys: readonly string[];
  /** Full set of settled thread keys (including collapsed shelves) for eligibility filtering. */
  readonly settledKeySet: ReadonlySet<string>;
  /** Full set of snoozed thread keys (including collapsed shelves) for eligibility filtering. */
  readonly snoozedKeySet: ReadonlySet<string>;
}

export interface ResolveThreadDepartureInput {
  readonly sections: SidebarNavigationSections;
  /** Listed row key (canonical sidebar row key; for child/subagent routes, its listed ancestor key). */
  readonly anchorKey: string;
  readonly action: ThreadDepartureAction;
  readonly coDepartingKeys?: ReadonlySet<string> | undefined;
  /** Whether to wrap within the canonical section and fall back to other sections (false for send-next). */
  readonly wrap?: boolean | undefined;
}

function appendUnique(
  out: string[],
  seen: Set<string>,
  keys: readonly string[],
  isEligible: (key: string) => boolean,
): void {
  for (const key of keys) {
    if (seen.has(key) || !isEligible(key)) continue;
    seen.add(key);
    out.push(key);
  }
}

/**
 * Resolves ordered next-thread candidates when the active thread departs (settle, snooze, archive,
 * delete, or send-next), anchored to the thread's canonical section rather than top mirror slots.
 */
export function resolveThreadDepartureCandidates(
  input: ResolveThreadDepartureInput,
): readonly string[] {
  const { sections, anchorKey, action, coDepartingKeys } = input;
  const wrap = input.wrap ?? action !== "send-next";
  const allowParked = action === "archive" || action === "delete";

  const isNotDeparting = (key: string): boolean =>
    key !== anchorKey && !(coDepartingKeys?.has(key) ?? false);
  const isActiveEligible = (key: string): boolean =>
    isNotDeparting(key) && !sections.settledKeySet.has(key) && !sections.snoozedKeySet.has(key);

  const out: string[] = [];
  const seen = new Set<string>();

  // 1. Custom favorite folder mode: keep navigation strictly inside the active folder.
  if (sections.favoriteKeys !== null) {
    const fav = sections.favoriteKeys;
    const idx = fav.indexOf(anchorKey);
    const forward = idx === -1 ? fav : fav.slice(idx + 1);
    const backward = idx <= 0 ? [] : fav.slice(0, idx).reverse();

    appendUnique(out, seen, forward, isActiveEligible);
    if (wrap) {
      appendUnique(out, seen, backward, isActiveEligible);
      if (allowParked) {
        appendUnique(out, seen, forward, isNotDeparting);
        appendUnique(out, seen, backward, isNotDeparting);
      }
    }
    return out;
  }

  // 2. Canonical `最近` (active) section — includes completed threads mirrored in `工作中`
  //    and threads that also have an unsent draft in `待编辑`.
  const activeIdx = sections.activeKeys.indexOf(anchorKey);
  if (activeIdx !== -1) {
    appendUnique(out, seen, sections.activeKeys.slice(activeIdx + 1), isActiveEligible);
    if (wrap) {
      // Stay in `最近`: when clearing the last item, step up to the nearest remaining `最近` row.
      appendUnique(out, seen, sections.activeKeys.slice(0, activeIdx).reverse(), isActiveEligible);
      // Only fall back out of `最近` once `最近` has no eligible threads left.
      appendUnique(out, seen, sections.workingOnlyKeys, isActiveEligible);
      appendUnique(out, seen, sections.pinnedKeys, isActiveEligible);
    }
    return out;
  }

  // 3. Canonical `置顶` (visible pinned) section.
  const pinnedIdx = sections.pinnedKeys.indexOf(anchorKey);
  if (pinnedIdx !== -1) {
    appendUnique(out, seen, sections.pinnedKeys.slice(pinnedIdx + 1), isActiveEligible);
    appendUnique(out, seen, sections.activeKeys, isActiveEligible);
    if (wrap) {
      appendUnique(out, seen, sections.pinnedKeys.slice(0, pinnedIdx).reverse(), isActiveEligible);
      appendUnique(out, seen, sections.workingOnlyKeys, isActiveEligible);
    }
    return out;
  }

  // 4. Canonical `工作中` (actively running, non-pinned, non-active) section.
  const workingIdx = sections.workingOnlyKeys.indexOf(anchorKey);
  if (workingIdx !== -1) {
    appendUnique(out, seen, sections.workingOnlyKeys.slice(workingIdx + 1), isActiveEligible);
    appendUnique(out, seen, sections.activeKeys, isActiveEligible);
    if (wrap) {
      appendUnique(
        out,
        seen,
        sections.workingOnlyKeys.slice(0, workingIdx).reverse(),
        isActiveEligible,
      );
      appendUnique(out, seen, sections.pinnedKeys, isActiveEligible);
    }
    return out;
  }

  // 5. Deleting/archiving an already-snoozed or already-settled thread: stay in its shelf if visible,
  //    then fall back to active/working/pinned.
  if (allowParked) {
    const snoozedIdx = sections.snoozedKeys.indexOf(anchorKey);
    if (snoozedIdx !== -1) {
      appendUnique(out, seen, sections.snoozedKeys.slice(snoozedIdx + 1), isNotDeparting);
      if (wrap) {
        appendUnique(
          out,
          seen,
          sections.snoozedKeys.slice(0, snoozedIdx).reverse(),
          isNotDeparting,
        );
      }
    }
    const settledIdx = sections.settledKeys.indexOf(anchorKey);
    if (settledIdx !== -1) {
      appendUnique(out, seen, sections.settledKeys.slice(settledIdx + 1), isNotDeparting);
      if (wrap) {
        appendUnique(
          out,
          seen,
          sections.settledKeys.slice(0, settledIdx).reverse(),
          isNotDeparting,
        );
      }
    }
  }

  // 6. Anchor not listed in any expanded section (e.g. collapsed pinned thread settled via working
  //    mirror, or thread opened from outside the current scope): fall back to `最近` first.
  if (wrap) {
    appendUnique(out, seen, sections.activeKeys, isActiveEligible);
    appendUnique(out, seen, sections.workingOnlyKeys, isActiveEligible);
    appendUnique(out, seen, sections.pinnedKeys, isActiveEligible);
  }
  return out;
}

/**
 * Returns true when `departingKey` is either the exact current route thread or its listed sidebar
 * ancestor (e.g. settling/archiving/deleting a parent thread while viewing one of its subagents).
 */
export function isDepartingRouteThread(input: {
  readonly departingKey: string;
  readonly currentRouteKey: string | null;
  readonly currentListedRowKey: string | null;
}): boolean {
  if (input.currentRouteKey === null) return false;
  return (
    input.currentRouteKey === input.departingKey || input.currentListedRowKey === input.departingKey
  );
}
