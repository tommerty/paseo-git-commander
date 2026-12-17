import { useSyncExternalStore } from "react";
import type { Outcome, RemoteAction } from "../shared/contracts";

export type Tab = "changes" | "history" | "stashes";

/** Something the user has to read or decide, with what they were doing at the time. */
export interface Notice {
  outcome: Exclude<Outcome, { kind: "done" }>;
  retry?: { remote: RemoteAction } | { switchTo: { name: string; remote: string | null } };
}

/** Kept outside the dropdown, because closing it unmounts everything inside. */
export interface WorkspaceState {
  tab: Tab;
  message: string;
  amend: boolean;
  unticked: ReadonlySet<string>;
  notice: Notice | null;
}

const INITIAL: WorkspaceState = {
  tab: "changes",
  message: "",
  amend: false,
  unticked: new Set(),
  notice: null,
};

const states = new Map<string, WorkspaceState>();
const listeners = new Set<() => void>();

export const getState = (workspaceId: string) => states.get(workspaceId) ?? INITIAL;

export function setState(workspaceId: string, patch: Partial<WorkspaceState>) {
  states.set(workspaceId, { ...getState(workspaceId), ...patch });
  for (const listener of listeners) listener();
}

export const forget = (workspaceId: string) => void states.delete(workspaceId);

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export const useWorkspaceState = (workspaceId: string) =>
  useSyncExternalStore(subscribe, () => getState(workspaceId));
