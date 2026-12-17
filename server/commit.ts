import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { z } from "zod";
import type { commitSchema, Outcome } from "../shared/contracts";
import { gitRead, gitWrite, plural, writing, type Repo } from "./git";
import { guarded } from "./sync";
import { isLastCommitUnpushed, readInProgress, readWorkingTree, type Entry } from "./status";

const failed = (message: string): Outcome => ({ kind: "failed", message });
const done = (message: string): Outcome => ({ kind: "done", message });

/** Passes paths on stdin, so thousands of files cannot overflow the command line. */
const FROM_STDIN = ["--pathspec-from-file=-", "--pathspec-file-nul"];
const joinPaths = (paths: readonly string[]) => paths.join("\0");

function selectEntries(entries: readonly Entry[], paths: readonly string[]): Entry[] {
  const wanted = new Set(paths);
  return entries.filter((entry) => wanted.has(entry.path));
}

const allPaths = (entries: readonly Entry[]) => [
  ...new Set(entries.flatMap(({ path, origPath }) => (origPath ? [path, origPath] : [path]))),
];

async function hasConflictMarkers(repo: Repo, entry: Entry): Promise<boolean> {
  if (entry.index !== "u") return false;
  const text = await readFile(join(repo.root, entry.path), "utf8").catch(() => "");
  return /^(<{7}|>{7}) /m.test(text);
}

async function stage(repo: Repo, entries: readonly Entry[]): Promise<void> {
  // A path whose change is already staged may exist nowhere on disk, which `git add` rejects.
  const paths = entries
    .filter((entry) => entry.worktree !== ".")
    .flatMap((entry) =>
      entry.origPath && entry.worktree === "R" ? [entry.path, entry.origPath] : [entry.path],
    );
  if (paths.length === 0) return;
  await gitWrite(repo.root, ["add", "--all", ...FROM_STDIN], {
    input: joinPaths(paths),
    literalPaths: true,
  });
}

export interface CommitInput {
  paths: readonly string[];
  message: string;
  amend: boolean;
}

export function commit(repo: Repo, { paths, message, amend }: CommitInput): Promise<Outcome> {
  return guarded(() =>
    writing(repo, "Committing… approve the signature if asked", async () => {
      const text = message.trim();
      const tree = await readWorkingTree(repo);
      const entries = selectEntries(tree.entries, paths);
      if (entries.length < new Set(paths).size)
        return failed("The files changed while you were choosing. Check the list and try again.");
      const messageArgs = text ? ["-m", text] : ["--no-edit"];
      const busy = readInProgress(repo);
      // Git already wrote a message for a merge.
      if (!text && !amend && busy !== "merge") return failed("Write a commit message first.");

      if (busy === "merge") {
        if (amend) return failed("Finish the merge before amending.");
        for (const entry of entries)
          if (await hasConflictMarkers(repo, entry))
            return failed(`${entry.path} still has conflict markers.`);
        const chosen = new Set(entries);
        const left = tree.entries.find((entry) => entry.index === "u" && !chosen.has(entry));
        if (left) return failed(`${left.path} is still in conflict. Fix it and tick it.`);
        // Git only commits a merge whole, so it takes what the merge staged plus the ticked files.
        await stage(repo, entries);
        await gitWrite(repo.root, ["commit", ...messageArgs]);
        return done("Committed the merge");
      }
      if (busy) return failed("Finish or abort the current operation first.");
      if (entries.length === 0 && !amend) return failed("Tick at least one file to commit.");
      if (amend && !(tree.hasCommits && (await isLastCommitUnpushed(repo))))
        return failed("The last commit is already on a remote, so it can't be amended.");

      await stage(repo, entries);
      await gitWrite(
        repo.root,
        ["commit", ...(amend ? ["--amend"] : []), "--only", ...messageArgs, ...(entries.length > 0 ? FROM_STDIN : [])],
        { input: joinPaths(allPaths(entries)), literalPaths: true },
      );
      return done(amend ? "Amended the last commit" : `Committed ${plural(entries.length, "file")}`);
    }),
  );
}

/** Removes the last commit and keeps its changes. Returns its message for the commit box. */
export async function undoLastCommit(
  repo: Repo,
  sha: string,
): Promise<{ outcome: Outcome; message: string }> {
  let message = "";
  const outcome = await guarded(() =>
    writing(repo, "Undoing…", async () => {
      if (readInProgress(repo)) return failed("Finish or abort the current operation first.");
      const { stdout } = await gitRead(repo.root, ["log", "-1", "--format=%H%x00%P%x00%B"]);
      const [head, parents, body] = stdout.split("\0");
      if (head !== sha) return failed("There is a newer commit now. Check the list and try again.");
      if (!(await isLastCommitUnpushed(repo)))
        return failed("This commit is already on a remote, so it can't be undone here.");
      const parentCount = parents.split(" ").filter(Boolean).length;
      if (parentCount > 1) return failed("Merge commits can't be undone here.");
      if (parentCount === 0) await gitWrite(repo.root, ["update-ref", "-d", "HEAD", head]);
      else await gitWrite(repo.root, ["reset", "--soft", "HEAD~1"]);
      message = body.trim();
      return done("Undid the last commit. Its changes are uncommitted again.");
    }),
  );
  return { outcome, message };
}

export function discard(repo: Repo, paths: readonly string[]): Promise<Outcome> {
  return guarded(() =>
    writing(repo, "Discarding…", async () => {
      if (readInProgress(repo)) return failed("Finish or abort the current operation first.");
      const { entries, hasCommits } = await readWorkingTree(repo);
      const chosen = selectEntries(entries, paths);
      if (chosen.length === 0) return failed("Those files have no changes any more.");
      const all = allPaths(chosen);
      const committed = new Set<string>();
      if (hasCommits) {
        const { stdout } = await gitRead(repo.root, ["ls-tree", "-r", "-z", "--name-only", "HEAD"]);
        for (const path of stdout.split("\0")) committed.add(path);
      }
      const restore = all.filter((path) => committed.has(path));
      const remove = all.filter((path) => !committed.has(path));
      if (restore.length > 0)
        await gitWrite(repo.root, ["restore", "--source=HEAD", "--staged", "--worktree", ...FROM_STDIN], {
          input: joinPaths(restore),
          literalPaths: true,
        });
      if (remove.length > 0) {
        await gitWrite(repo.root, ["rm", "--cached", "--force", "--quiet", "--ignore-unmatch", "--", ...remove], {
          literalPaths: true,
        });
        await gitWrite(repo.root, ["clean", "--force", "--quiet", "--", ...remove], {
          literalPaths: true,
        });
      }
      return done(`Discarded changes in ${plural(chosen.length, "file")}`);
    }),
  );
}

export async function readHistory(repo: Repo): Promise<z.infer<typeof commitSchema>[]> {
  const { hasCommits } = await readWorkingTree(repo);
  if (!hasCommits) return [];
  const [log, unpushed] = await Promise.all([
    gitRead(repo.root, ["log", "-z", "-n", "30", "--format=%H%x1f%P%x1f%an%x1f%ct%x1f%s"]),
    gitRead(repo.root, ["rev-list", "--max-count=30", "HEAD", "--not", "--remotes"]),
  ]);
  const local = new Set(unpushed.stdout.split("\n"));
  return log.stdout
    .split("\0")
    .filter(Boolean)
    .map((record) => {
      const [sha, parents, author, time, subject] = record.split("\x1f");
      return {
        sha,
        subject,
        author,
        time: Number(time) * 1000,
        unpushed: local.has(sha),
        isMerge: parents.includes(" "),
      };
    });
}
