import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findRepo } from "./git";

/** Git settings for tests only, so the developer's own signing and hooks stay out of them. */
export function isolateGit() {
  process.env.GIT_CONFIG_GLOBAL = "/dev/null";
  process.env.GIT_CONFIG_SYSTEM = "/dev/null";
  for (const role of ["AUTHOR", "COMMITTER"]) {
    process.env[`GIT_${role}_NAME`] = "Test";
    process.env[`GIT_${role}_EMAIL`] = "test@example.com";
  }
}

export function createWorld() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "git-commander-")));
  const git = (dir: string, ...args: string[]) =>
    execFileSync("git", args, { cwd: join(base, dir), encoding: "utf8", stdio: "pipe" }).trimEnd();
  const write = (path: string, text: string) => writeFileSync(join(base, path), text);
  const read = (path: string) => readFileSync(join(base, path), "utf8");
  const commitFile = (dir: string, file: string, text: string) => {
    write(`${dir}/${file}`, text);
    git(dir, "add", "-A", "--", file);
    git(dir, "commit", "-m", `Change ${file}`, "--", file);
  };
  git(".", "init", "--bare", "-b", "main", "remote.git");
  git(".", "clone", "-q", "remote.git", "mine");
  git("mine", "switch", "-c", "main");
  commitFile("mine", "a.txt", "a\n");
  commitFile("mine", "b.txt", "b\n");
  git("mine", "push", "-q", "-u", "origin", "main");
  git(".", "clone", "-q", "remote.git", "theirs");
  return {
    base,
    git,
    write,
    read,
    commitFile,
    repo: () => findRepo(join(base, "mine")),
    /** Someone else pushes a commit. */
    theyPush(file: string, text: string) {
      git("theirs", "pull", "-q", "--rebase");
      commitFile("theirs", file, text);
      git("theirs", "push", "-q");
    },
    cleanup: () => rmSync(base, { recursive: true, force: true }),
  };
}
export type World = ReturnType<typeof createWorld>;
