import type { GitStatus, RemoteAction } from "../shared/contracts";

export const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`;

export function timeAgo(time: number, now = Date.now()): string {
  const minutes = Math.floor((now - time) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 60 * 24) return `${Math.floor(minutes / 60)}h`;
  return `${Math.floor(minutes / (60 * 24))}d`;
}

export interface HeaderState {
  branch: string | null;
  ahead: number;
  behind: number;
  dirty: boolean;
}

export function headerLabel({ branch, ahead, behind, dirty }: HeaderState): string {
  const name = branch ?? "detached";
  return [
    name.length > 24 ? `${name.slice(0, 23)}…` : name,
    behind > 0 ? `↓${behind}` : "",
    ahead > 0 ? `↑${ahead}` : "",
    dirty ? "•" : "",
  ]
    .filter(Boolean)
    .join(" ");
}

export interface Primary {
  action: RemoteAction;
  label: string;
  icon: string;
}

/** The next useful step for this branch. */
export function primaryAction(status: GitStatus): Primary {
  const { branch, hasCommits, hasRemote, remoteBranch, ahead, behind, inProgress } = status;
  if (inProgress === "merge" || inProgress === "rebase")
    return { action: "abort", label: `Abort ${inProgress}`, icon: "X" };
  const fetch: Primary = { action: "fetch", label: "Fetch", icon: "RefreshCw" };
  if (!branch || !hasCommits || !hasRemote || inProgress) return fetch;
  if (!remoteBranch) return { action: "push", label: "Publish branch", icon: "CloudUpload" };
  if (ahead > 0 && behind > 0)
    return { action: "sync", label: `Sync: pull ${behind}, then push ${ahead}`, icon: "ArrowDownUp" };
  if (behind > 0)
    return { action: "pull", label: `Pull ${plural(behind, "commit")}`, icon: "ArrowDown" };
  if (ahead > 0) return { action: "push", label: `Push ${plural(ahead, "commit")}`, icon: "ArrowUp" };
  return fetch;
}
