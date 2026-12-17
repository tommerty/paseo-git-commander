import { existsSync } from "node:fs";
import { join } from "node:path";
import type { ChangedFile, GitStatus } from "../shared/contracts";
import { currentOperation, gitRead, type Repo } from "./git";

/** One entry of `git status`, with the two-letter state Git reports. */
export interface Entry {
  path: string;
  origPath: string | null;
  /** Index state, then worktree state. `?` is untracked and `u` is unmerged. */
  index: string;
  worktree: string;
}

export interface WorkingTree {
  branch: string | null;
  hasCommits: boolean;
  entries: Entry[];
}

export function parseStatus(output: string): WorkingTree {
  const fields = output.split("\0");
  const tree: WorkingTree = { branch: null, hasCommits: true, entries: [] };
  for (let index = 0; index < fields.length; index += 1) {
    const field = fields[index];
    const type = field[0];
    if (field.startsWith("# branch.oid ")) tree.hasCommits = !field.endsWith("(initial)");
    else if (field.startsWith("# branch.head ")) {
      const head = field.slice("# branch.head ".length);
      tree.branch = head === "(detached)" ? null : head;
    } else if (type === "?")
      tree.entries.push({ path: field.slice(2), origPath: null, index: "?", worktree: "?" });
    else if (type === "1" || type === "2" || type === "u") {
      // Fixed number of space-separated columns, then a path that may contain spaces.
      const columns = type === "1" ? 8 : type === "2" ? 9 : 10;
      const path = field.split(" ").slice(columns).join(" ");
      let origPath: string | null = null;
      if (type === "2") {
        index += 1;
        origPath = fields[index];
      }
      tree.entries.push({
        path,
        origPath,
        index: type === "u" ? "u" : field[2],
        worktree: type === "u" ? "u" : field[3],
      });
    }
  }
  return tree;
}

export async function readWorkingTree(repo: Repo): Promise<WorkingTree> {
  const { stdout } = await gitRead(repo.root, [
    "status",
    "--porcelain=v2",
    "--branch",
    "-z",
    "--untracked-files=all",
  ]);
  return parseStatus(stdout);
}

export function parseNumstat(output: string): Map<string, [number | null, number | null]> {
  const counts = new Map<string, [number | null, number | null]>();
  const fields = output.split("\0");
  for (let index = 0; index < fields.length; index += 1) {
    const match = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(fields[index]);
    if (!match) continue;
    let path = match[3];
    // A rename leaves the path empty and puts the old and new paths in the next two fields.
    if (!path) {
      path = fields[index + 2];
      index += 2;
    }
    const count = (value: string) => (value === "-" ? null : Number(value));
    counts.set(path, [count(match[1]), count(match[2])]);
  }
  return counts;
}

function kindOf({ index, worktree }: Entry): ChangedFile["kind"] {
  if (index === "?") return "untracked";
  if (index === "u") return "conflicted";
  if (index === "R" || worktree === "R") return "renamed";
  if (index === "A" || worktree === "A" || index === "C") return "added";
  if (index === "D" || worktree === "D") return "deleted";
  return "modified";
}

export interface RemoteBranch {
  /** Full ref, such as `refs/remotes/origin/main`. */
  ref: string;
  /** Short name, such as `origin/main`. */
  name: string;
  remote: string;
  /** Ref on the remote, such as `refs/heads/main`. */
  remoteRef: string;
}

/**
 * The remote copy that `git push` would update. Git leaves it empty when the branch only tracks
 * its base, such as `feat` tracking `origin/main`. Using the upstream there would push a feature
 * branch into main.
 */
export async function findRemoteBranch(repo: Repo, branch: string): Promise<RemoteBranch | null> {
  const { stdout } = await gitRead(repo.root, [
    "for-each-ref",
    "--format=%(push)%09%(push:short)%09%(push:remotename)%09%(push:remoteref)",
    `refs/heads/${branch}`,
  ]);
  const [ref, name, remote, remoteRef] = stdout.trimEnd().split("\t");
  if (!ref?.startsWith("refs/remotes/") || !remote) return null;
  const exists = await gitRead(repo.root, ["rev-parse", "--verify", "--quiet", ref], {
    accept: [1],
  });
  if (exists.code !== 0) return null;
  return { ref, name, remote, remoteRef: remoteRef || `refs/heads/${branch}` };
}

export async function countAheadBehind(
  repo: Repo,
  ref: string,
): Promise<{ ahead: number; behind: number }> {
  const { stdout } = await gitRead(repo.root, [
    "rev-list",
    "--left-right",
    "--count",
    `HEAD...${ref}`,
  ]);
  const [ahead, behind] = stdout.trim().split(/\s+/).map(Number);
  return { ahead, behind };
}

export async function listRemotes(repo: Repo): Promise<string[]> {
  const { stdout } = await gitRead(repo.root, ["remote"]);
  return stdout.split("\n").filter(Boolean);
}

export function readInProgress(repo: Repo): GitStatus["inProgress"] {
  const has = (name: string) => existsSync(join(repo.gitDir, name));
  if (has("rebase-merge") || has("rebase-apply")) return "rebase";
  if (has("MERGE_HEAD")) return "merge";
  if (has("CHERRY_PICK_HEAD") || has("REVERT_HEAD")) return "other";
  return null;
}

export async function isLastCommitUnpushed(repo: Repo): Promise<boolean> {
  const { stdout } = await gitRead(repo.root, [
    "rev-list",
    "--max-count=1",
    "--no-walk",
    "HEAD",
  ]);
  const head = stdout.trim();
  const onRemotes = await gitRead(repo.root, [
    "for-each-ref",
    "--count=1",
    `--contains=${head}`,
    "--format=%(refname)",
    "refs/remotes",
  ]);
  return onRemotes.stdout.trim() === "";
}

const MAX_FILES = 300;

export async function readStatus(
  repo: Repo,
): Promise<Omit<GitStatus, "lastFetchedAt" | "fetchError" | "autoFetchPaused">> {
  const tree = await readWorkingTree(repo);
  const [remotes, remoteBranch, counts, lastCommitUnpushed] = await Promise.all([
    listRemotes(repo),
    tree.branch && tree.hasCommits ? findRemoteBranch(repo, tree.branch) : null,
    tree.hasCommits && tree.entries.length > 0
      ? gitRead(repo.root, ["diff", "--numstat", "-z", "-M", "HEAD"]).then((result) =>
          parseNumstat(result.stdout),
        )
      : new Map<string, [number | null, number | null]>(),
    tree.hasCommits ? isLastCommitUnpushed(repo) : false,
  ]);
  const { ahead, behind } = remoteBranch
    ? await countAheadBehind(repo, remoteBranch.ref)
    : { ahead: 0, behind: 0 };
  return {
    branch: tree.branch,
    hasCommits: tree.hasCommits,
    hasRemote: remotes.length > 0,
    remoteBranch: remoteBranch?.name ?? null,
    ahead,
    behind,
    files: tree.entries.slice(0, MAX_FILES).map((entry) => ({
      path: entry.path,
      origPath: entry.origPath,
      kind: kindOf(entry),
      additions: counts.get(entry.path)?.[0] ?? null,
      deletions: counts.get(entry.path)?.[1] ?? null,
    })),
    fileCount: tree.entries.length,
    inProgress: readInProgress(repo),
    lastCommitUnpushed,
    operation: currentOperation(repo),
  };
}
