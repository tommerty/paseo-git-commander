import type { Outcome } from "../shared/contracts";
import { fetchAll } from "./fetch";
import { errorText, GitError, gitRead, gitWrite, plural, writing, type Repo } from "./git";
import {
  countAheadBehind,
  findRemoteBranch,
  listRemotes,
  readInProgress,
  readWorkingTree,
  type RemoteBranch,
  type WorkingTree,
} from "./status";

export type Integrate = "merge" | "rebase";

const failed = (message: string): Outcome => ({ kind: "failed", message });
const done = (message: string): Outcome => ({ kind: "done", message });

// Git would otherwise name the full ref in the merge commit.
const mergeMessage = (remote: RemoteBranch) => [
  "-m",
  `Merge remote-tracking branch '${remote.name}'`,
];

const splitPaths = (output: string) => output.split("\0").filter(Boolean);

/** Files that conflict when HEAD and `ref` merge. Runs in memory and changes nothing. */
async function findConflicts(repo: Repo, ref: string): Promise<string[]> {
  const result = await gitRead(
    repo.root,
    ["merge-tree", "--write-tree", "--name-only", "--no-messages", "-z", "HEAD", ref],
    { accept: [1] },
  );
  if (result.code === 0) return [];
  // The first field is the merged tree's ID.
  return [...new Set(splitPaths(result.stdout).slice(1))];
}

/** Files with uncommitted edits that incoming commits also change. */
async function findOverlap(repo: Repo, tree: WorkingTree, ref: string): Promise<string[]> {
  if (tree.entries.length === 0) return [];
  const { stdout } = await gitRead(repo.root, [
    "diff",
    "--name-only",
    "--no-renames",
    "-z",
    `HEAD...${ref}`,
  ]);
  const incoming = new Set(splitPaths(stdout));
  return tree.entries
    .flatMap((entry) => (entry.origPath ? [entry.path, entry.origPath] : [entry.path]))
    .filter((path) => incoming.has(path));
}

async function integrateRemote(
  repo: Repo,
  remote: RemoteBranch,
  ahead: number,
  integrate: Integrate,
): Promise<Outcome | null> {
  const tree = await readWorkingTree(repo);
  if (ahead > 0) {
    const conflicts = await findConflicts(repo, remote.ref);
    if (conflicts.length > 0) return { kind: "conflicts", files: conflicts };
  }
  const overlap = await findOverlap(repo, tree, remote.ref);
  if (overlap.length > 0) return { kind: "overlap", files: overlap };

  if (ahead === 0) {
    await gitWrite(repo.root, ["merge", "--ff-only", remote.ref]);
    return null;
  }
  if (integrate === "rebase") {
    try {
      await gitWrite(repo.root, ["rebase", "--autostash", remote.ref]);
    } catch (error) {
      if (readInProgress(repo) !== "rebase") throw error;
      const conflicts = (await readWorkingTree(repo)).entries
        .filter((entry) => entry.index === "u")
        .map((entry) => entry.path);
      await gitWrite(repo.root, ["rebase", "--abort"]);
      if (conflicts.length === 0) throw error;
      return { kind: "conflicts", files: conflicts };
    }
    return null;
  }
  // Git merges around edits in other files, so they stay untouched. It only refuses to start a
  // merge commit while something is staged.
  const staged = tree.entries.some((entry) => !".?".includes(entry.index));
  try {
    await gitWrite(repo.root, [
      "merge",
      "--no-edit",
      ...mergeMessage(remote),
      ...(staged ? ["--autostash"] : []),
      remote.ref,
    ]);
  } catch (error) {
    // Conflicts were ruled out, so a hook or a refused signature stopped the commit.
    if (readInProgress(repo) === "merge") await gitWrite(repo.root, ["merge", "--abort"]);
    throw error;
  }
  return null;
}

/** The remote branch moved. The last case is a move while the push itself was running. */
const isRejected = (error: unknown) =>
  error instanceof GitError &&
  /fetch first|non-fast-forward|remote rejected.*(cannot lock ref|incorrect old value|failed to update ref)/.test(error.stderr);

async function pushBranch(repo: Repo, branch: string, remote: RemoteBranch): Promise<void> {
  await gitWrite(repo.root, [
    "push",
    remote.remote,
    `refs/heads/${branch}:${remote.remoteRef}`,
  ]);
}

async function publish(repo: Repo, branch: string): Promise<Outcome> {
  const remotes = await listRemotes(repo);
  const config = async (key: string) =>
    (await gitRead(repo.root, ["config", "--get", key], { accept: [1] })).stdout.trim();
  const preferred =
    (await config(`branch.${branch}.pushRemote`)) || (await config("remote.pushDefault"));
  const remote = [preferred, "origin", remotes[0]].find((name) => name && remotes.includes(name));
  if (!remote) return failed("This repository has no remote to publish to.");
  await gitWrite(repo.root, [
    "push",
    "--set-upstream",
    remote,
    `refs/heads/${branch}:refs/heads/${branch}`,
  ]);
  return done(`Published ${branch} to ${remote}`);
}

export interface SyncOptions {
  pull: boolean;
  push: boolean;
  integrate: Integrate;
}

export async function sync(repo: Repo, options: SyncOptions): Promise<Outcome> {
  return guarded(() =>
    writing(repo, "Fetching…", async (setStep) => {
      let pulled = 0;
      let merges = 0;
      // Someone can push between our fetch and our push, so go round once more.
      for (let attempt = 0; ; attempt += 1) {
        const busy = readInProgress(repo);
        if (busy) return failed(`Finish or abort the ${busy === "other" ? "operation" : busy} first.`);
        setStep("Fetching…");
        await fetchAll(repo);
        const { branch, hasCommits } = await readWorkingTree(repo);
        if (!branch) return failed("Switch to a branch first. No branch is checked out.");
        if (!hasCommits) return failed("Make a first commit before syncing.");
        const remote = await findRemoteBranch(repo, branch);
        if (!remote) {
          if (!options.push) return failed(`${branch} is not on a remote yet, so there is nothing to pull.`);
          setStep(`Publishing ${branch}…`);
          return publish(repo, branch);
        }
        const { ahead, behind } = await countAheadBehind(repo, remote.ref);
        if (behind > 0) {
          if (!options.pull)
            return failed(`${remote.name} has ${plural(behind, "new commit")}. Use Sync to pull and push.`);
          setStep(`Pulling ${plural(behind, "commit")}…`);
          const stopped = await integrateRemote(repo, remote, ahead, options.integrate);
          if (stopped) return stopped;
          pulled += behind;
          if (ahead > 0 && options.integrate === "merge") merges += 1;
        }
        const pulledText = pulled > 0 ? `Pulled ${plural(pulled, "commit")}` : "";
        if (!options.push) return done(pulledText || "Already up to date");
        const toPush = (await countAheadBehind(repo, remote.ref)).ahead;
        if (toPush === 0) return done(pulledText || "Already up to date");
        setStep(`Pushing ${plural(toPush, "commit")}…`);
        try {
          await pushBranch(repo, branch, remote);
        } catch (error) {
          if (options.pull && attempt === 0 && isRejected(error)) continue;
          throw error;
        }
        const pushedText = `ushed ${plural(toPush - merges, "commit")}${merges > 0 ? " and the merge" : ""}`;
        return done(pulledText ? `${pulledText}, p${pushedText}` : `P${pushedText}`);
      }
    }),
  );
}

/** Starts a merge that is known to conflict, for the user or an agent to finish. */
export async function mergeAndResolve(repo: Repo): Promise<Outcome> {
  return guarded(() =>
    writing(repo, "Merging…", async () => {
      const tree = await readWorkingTree(repo);
      const remote = tree.branch ? await findRemoteBranch(repo, tree.branch) : null;
      if (!remote) return failed("There is no remote branch to merge.");
      const overlap = await findOverlap(repo, tree, remote.ref);
      if (overlap.length > 0) return { kind: "overlap", files: overlap };
      if (tree.entries.some((entry) => !".?".includes(entry.index)))
        return failed("Commit or stash your staged files first.");
      const result = await gitWrite(repo.root, ["merge", "--no-edit", ...mergeMessage(remote), remote.ref], {
        accept: [1],
      });
      if (result.code === 0) return done("Merged without conflicts");
      if (readInProgress(repo) !== "merge") throw new GitError(1, result.stderr, result.stdout, false);
      return done("Merge started. Fix the conflicted files, then commit.");
    }),
  );
}

export async function abort(repo: Repo): Promise<Outcome> {
  return guarded(() =>
    writing(repo, "Aborting…", async () => {
      const busy = readInProgress(repo);
      if (busy !== "merge" && busy !== "rebase") return failed("There is no merge to abort.");
      await gitWrite(repo.root, [busy, "--abort"]);
      return done(`Aborted the ${busy}`);
    }),
  );
}

export async function guarded(task: () => Promise<Outcome>): Promise<Outcome> {
  try {
    return await task();
  } catch (error) {
    return failed(errorText(error));
  }
}
