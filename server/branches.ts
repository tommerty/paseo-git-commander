import type { Branch, Outcome, Stash } from "../shared/contracts";
import { errorText, GitError, gitRead, gitWrite, plural, writing, type Repo } from "./git";
import { readInProgress, readWorkingTree } from "./status";
import { guarded } from "./sync";

const failed = (message: string): Outcome => ({ kind: "failed", message });
const done = (message: string): Outcome => ({ kind: "done", message });

export async function listBranches(repo: Repo): Promise<Branch[]> {
  const { stdout } = await gitRead(repo.root, [
    "for-each-ref",
    "--sort=-committerdate",
    "--format=%(refname)%09%(HEAD)%09%(worktreepath)%09%(upstream:track,nobracket)%09%(symref)",
    "refs/heads",
    "refs/remotes",
  ]);
  const local: Branch[] = [];
  const remote: Branch[] = [];
  for (const line of stdout.split("\n").filter(Boolean)) {
    const [ref, head, worktree, track, symref] = line.split("\t");
    if (ref.startsWith("refs/heads/")) {
      const current = head === "*";
      local.push({
        name: ref.slice("refs/heads/".length),
        remote: null,
        current,
        ahead: Number(/ahead (\d+)/.exec(track)?.[1] ?? 0),
        behind: Number(/behind (\d+)/.exec(track)?.[1] ?? 0),
        inUse: worktree !== "" && !current,
      });
    } else if (!symref) {
      const [, , remoteName, ...name] = ref.split("/");
      remote.push({
        name: name.join("/"),
        remote: remoteName,
        current: false,
        ahead: 0,
        behind: 0,
        inUse: false,
      });
    }
  }
  const names = new Set(local.map((branch) => branch.name));
  return [...local, ...remote.filter((branch) => !names.has(branch.name))];
}

const STASH_LABEL = "git-commander";

async function saveStash(repo: Repo): Promise<void> {
  await gitWrite(repo.root, ["stash", "push", "--include-untracked", "-m", STASH_LABEL]);
}

export interface SwitchInput {
  name: string;
  remote: string | null;
  create: boolean;
  stash: boolean;
}

export function switchBranch(repo: Repo, input: SwitchInput): Promise<Outcome> {
  return guarded(() =>
    writing(repo, `Switching to ${input.name}…`, async () => {
      const busy = readInProgress(repo);
      if (busy) return failed("Finish or abort the current operation first.");
      const valid = await gitRead(repo.root, ["check-ref-format", "--branch", input.name], {
        accept: [1, 128],
      });
      if (valid.code !== 0) return failed(`"${input.name}" is not a valid branch name.`);
      const args = input.create
        ? ["switch", "--no-track", "-c", input.name]
        : input.remote
          ? ["switch", "-c", input.name, "--track", `${input.remote}/${input.name}`]
          : ["switch", "--no-guess", input.name];
      const stashed = input.stash && (await readWorkingTree(repo)).entries.length > 0;
      if (stashed) await saveStash(repo);
      try {
        await gitWrite(repo.root, args);
      } catch (error) {
        if (stashed) await gitWrite(repo.root, ["stash", "pop", "--index"]);
        if (error instanceof GitError && /would be (overwritten|removed)/.test(error.stderr))
          return { kind: "blocked", message: errorText(error) };
        throw error;
      }
      return done(
        `${input.create ? "Created" : "Switched to"} ${input.name}${stashed ? ". Your edits are stashed." : ""}`,
      );
    }),
  );
}

async function readStashes(repo: Repo): Promise<Array<Omit<Stash, "fileCount">>> {
  const { stdout } = await gitRead(repo.root, [
    "stash",
    "list",
    "-z",
    "--format=%H%x1f%ct%x1f%gs",
  ]);
  return stdout
    .split("\0")
    .filter(Boolean)
    .map((record) => {
      const [sha, time, subject] = record.split("\x1f");
      const match = /^(?:WIP on|On) (.+?): ([\s\S]*)$/.exec(subject);
      const ours = match?.[2] === STASH_LABEL;
      return {
        sha,
        time: Number(time) * 1000,
        branch: match && match[1] !== "(no branch)" ? match[1] : null,
        label: ours ? "Stashed changes" : (match?.[2] ?? subject),
        ours,
      };
    });
}

export async function listStashes(repo: Repo): Promise<Stash[]> {
  const stashes = (await readStashes(repo)).slice(0, 20);
  return Promise.all(
    stashes.map(async (stash) => {
      const files = await gitRead(repo.root, [
        "stash",
        "show",
        "--include-untracked",
        "--name-only",
        "-z",
        stash.sha,
      ]).catch(() => null);
      return { ...stash, fileCount: files ? files.stdout.split("\0").filter(Boolean).length : null };
    }),
  );
}

export function changeStash(
  repo: Repo,
  action: "save" | "restore" | "delete",
  sha: string | null,
): Promise<Outcome> {
  return guarded(() =>
    writing(repo, "Updating stashes…", async () => {
      if (readInProgress(repo)) return failed("Finish or abort the current operation first.");
      if (action === "save") {
        const count = (await readWorkingTree(repo)).entries.length;
        if (count === 0) return failed("There are no changes to stash.");
        await saveStash(repo);
        return done(`Stashed ${plural(count, "file")}`);
      }
      // Positions shift when anyone adds a stash, so find it again by commit.
      const position = (await readStashes(repo)).findIndex((stash) => stash.sha === sha);
      if (position < 0) return failed("That stash is gone.");
      const ref = `stash@{${position}}`;
      if (action === "delete") {
        await gitWrite(repo.root, ["stash", "drop", ref]);
        return done("Deleted the stash");
      }
      try {
        await gitWrite(repo.root, ["stash", "pop", ref]);
      } catch (error) {
        const conflicted = (await readWorkingTree(repo)).entries.some((entry) => entry.index === "u");
        if (!conflicted) throw error;
        return failed("The stash conflicts with newer changes. Fix the marked files. The stash is kept.");
      }
      return done("Restored the stash");
    }),
  );
}
