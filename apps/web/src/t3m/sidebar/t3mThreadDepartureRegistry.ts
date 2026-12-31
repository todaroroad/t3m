import type { ScopedThreadRef } from "@t3tools/contracts/environment";

export type T3mThreadRemovalAction = "archive" | "delete";

export interface T3mThreadDeparturePlan {
  readonly navigate: () => Promise<void>;
}

type PlanT3mThreadDeparture = (
  threadRef: ScopedThreadRef,
  options: {
    readonly action: T3mThreadRemovalAction;
    readonly coDepartingKeys?: ReadonlySet<string> | undefined;
  },
) => T3mThreadDeparturePlan | null;

let registeredDeparturePlanner: PlanT3mThreadDeparture | null = null;

export function registerT3mThreadDeparturePlanner(planner: PlanT3mThreadDeparture): () => void {
  registeredDeparturePlanner = planner;
  return () => {
    if (registeredDeparturePlanner === planner) {
      registeredDeparturePlanner = null;
    }
  };
}

/**
 * Snapshots sidebar-aware navigation before an archive or delete mutation mutates thread state.
 * Returns `null` when T3mSidebar is not mounted (e.g. official sidebar or isolated popout),
 * letting callers fall back to default navigation.
 */
export function planT3mThreadDeparture(
  threadRef: ScopedThreadRef,
  options: {
    readonly action: T3mThreadRemovalAction;
    readonly coDepartingKeys?: ReadonlySet<string> | undefined;
  },
): T3mThreadDeparturePlan | null {
  return registeredDeparturePlanner?.(threadRef, options) ?? null;
}
