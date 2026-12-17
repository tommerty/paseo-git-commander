import { chmodSync, existsSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { fetchDue } from "./auto-fetch";
import { fetchAll, fetchState } from "./fetch";
import { findRepo } from "./git";
import { readStatus } from "./status";
import { abort, mergeAndResolve, sync } from "./sync";
import { createWorld, isolateGit, type World } from "./test-repo";

let world: World;
beforeAll(isolateGit);
beforeEach(() => void (world = createWorld()));
afterEach(() => world.cleanup());

const both = { pull: true, push: true, integrate: "merge" } as const;
const remoteFiles = () => world.git("remote.git", "ls-tree", "--name-only", "main").split("\n");

describe("sync", () => {
  test("pushes when only ahead", async () => {
    world.commitFile("mine", "c.txt", "c\n");
    expect(await sync(await world.repo(), both)).toEqual({ kind: "done", message: "Pushed 1 commit" });
    expect(remoteFiles()).toContain("c.txt");
  });

  test("fast-forwards when only behind", async () => {
    world.theyPush("d.txt", "d\n");
    expect(await sync(await world.repo(), both)).toEqual({ kind: "done", message: "Pulled 1 commit" });
    expect(world.git("mine", "log", "--merges", "--oneline")).toBe("");
  });

  test.each(["merge", "rebase"] as const)(
    "with commits both ways, %s pulls, pushes and keeps uncommitted edits",
    async (integrate) => {
      world.commitFile("mine", "c.txt", "c\n");
      world.theyPush("d.txt", "d\n");
      world.write("mine/a.txt", "a edited\n");
      world.write("mine/new file.txt", "untracked\n");
      const outcome = await sync(await world.repo(), { ...both, integrate });
      expect(outcome).toEqual({
        kind: "done",
        message: `Pulled 1 commit, pushed ${integrate === "merge" ? "1 commit and the merge" : "1 commit"}`,
      });
      expect(remoteFiles()).toEqual(["a.txt", "b.txt", "c.txt", "d.txt"]);
      expect(world.read("mine/a.txt")).toBe("a edited\n");
      expect(world.read("mine/new file.txt")).toBe("untracked\n");
      expect(world.git("mine", "stash", "list")).toBe("");
    },
  );

  test("keeps staged edits too", async () => {
    world.commitFile("mine", "c.txt", "c\n");
    world.theyPush("d.txt", "d\n");
    world.write("mine/a.txt", "a staged\n");
    world.git("mine", "add", "a.txt");
    expect((await sync(await world.repo(), both)).kind).toBe("done");
    expect(world.read("mine/a.txt")).toBe("a staged\n");
    expect(world.git("mine", "stash", "list")).toBe("");
  });

  test.each(["merge", "rebase"] as const)("%s conflicts stop it before anything changes", async (integrate) => {
    world.commitFile("mine", "a.txt", "mine\n");
    world.theyPush("a.txt", "theirs\n");
    world.write("mine/b.txt", "b edited\n");
    const head = world.git("mine", "rev-parse", "HEAD");
    const outcome = await sync(await world.repo(), { ...both, integrate });
    expect(outcome).toEqual({ kind: "conflicts", files: ["a.txt"] });
    expect(world.git("mine", "rev-parse", "HEAD")).toBe(head);
    expect(world.git("mine", "status", "--porcelain")).toBe(" M b.txt");
    expect(world.read("mine/b.txt")).toBe("b edited\n");
  });

  test("a rebase that conflicts half way restores the branch and edits", async () => {
    // The end result merges cleanly, but replaying the first commit does not.
    world.commitFile("mine", "a.txt", "mine\n");
    world.commitFile("mine", "a.txt", "a\n");
    world.theyPush("a.txt", "theirs\n");
    world.write("mine/b.txt", "b edited\n");
    const head = world.git("mine", "rev-parse", "HEAD");
    const outcome = await sync(await world.repo(), { ...both, integrate: "rebase" });
    expect(outcome).toEqual({ kind: "conflicts", files: ["a.txt"] });
    expect(world.git("mine", "rev-parse", "HEAD")).toBe(head);
    expect(world.read("mine/b.txt")).toBe("b edited\n");
    expect(world.git("mine", "stash", "list")).toBe("");
  });

  test("incoming changes to a file being edited stop it before anything changes", async () => {
    world.theyPush("a.txt", "theirs\n");
    world.write("mine/a.txt", "my edit\n");
    expect(await sync(await world.repo(), both)).toEqual({ kind: "overlap", files: ["a.txt"] });
    expect(world.read("mine/a.txt")).toBe("my edit\n");
  });

  test("goes round again when someone pushes in the middle", async () => {
    world.commitFile("mine", "c.txt", "c\n");
    // The first push finds that the remote has moved.
    world.git("theirs", "commit", "--allow-empty", "-m", "Race");
    const hook = join(world.base, "mine/.git/hooks/pre-push");
    world.write(
      "mine/.git/hooks/pre-push",
      `#!/bin/sh\n[ -e "${world.base}/raced" ] && exit 0\ntouch "${world.base}/raced"\nunset GIT_DIR\ncd "${world.base}/theirs" && git push -q\n`,
    );
    chmodSync(hook, 0o755);
    const outcome = await sync(await world.repo(), both);
    expect(outcome).toEqual({ kind: "done", message: "Pulled 1 commit, pushed 1 commit and the merge" });
    expect(world.git("remote.git", "log", "--format=%s", "main")).toContain("Race");
    expect(world.git("mine", "log", "-1", "--format=%s")).toBe("Merge remote-tracking branch 'origin/main'");
  });

  test("a failed merge commit is backed out", async () => {
    world.commitFile("mine", "c.txt", "c\n");
    world.theyPush("d.txt", "d\n");
    world.git("mine", "config", "commit.gpgsign", "true");
    world.git("mine", "config", "gpg.program", "false");
    const head = world.git("mine", "rev-parse", "HEAD");
    expect((await sync(await world.repo(), both)).kind).toBe("failed");
    expect(world.git("mine", "rev-parse", "HEAD")).toBe(head);
    expect(world.git("mine", "status", "--porcelain")).toBe("");
    expect(existsSync(join(world.base, "mine/.git/MERGE_HEAD"))).toBe(false);
  });

  test("push alone refuses while there are commits to pull", async () => {
    world.commitFile("mine", "c.txt", "c\n");
    world.theyPush("d.txt", "d\n");
    const outcome = await sync(await world.repo(), { ...both, pull: false });
    expect(outcome.kind).toBe("failed");
    expect(remoteFiles()).not.toContain("c.txt");
  });

  test("a branch that only tracks its base is published, never pushed into it", async () => {
    world.git("mine", "switch", "-c", "feat/x", "--track", "origin/main");
    world.commitFile("mine", "c.txt", "c\n");
    expect((await readStatus(await world.repo())).remoteBranch).toBeNull();
    expect(await sync(await world.repo(), both)).toEqual({
      kind: "done",
      message: "Published feat/x to origin",
    });
    expect(remoteFiles()).not.toContain("c.txt");
    expect((await readStatus(await world.repo())).remoteBranch).toBe("origin/feat/x");
  });

  test("refuses on a detached HEAD", async () => {
    world.git("mine", "switch", "--detach");
    expect((await sync(await world.repo(), both)).kind).toBe("failed");
  });

  test("merge and resolve leaves the conflict, and abort takes it back", async () => {
    world.commitFile("mine", "a.txt", "mine\n");
    world.theyPush("a.txt", "theirs\n");
    world.write("mine/b.txt", "b edited\n");
    const repo = await world.repo();
    await sync(repo, both);
    expect((await mergeAndResolve(repo)).kind).toBe("done");
    const status = await readStatus(repo);
    expect(status.inProgress).toBe("merge");
    expect(status.files.find((file) => file.path === "a.txt")?.kind).toBe("conflicted");
    expect((await abort(repo)).kind).toBe("done");
    expect(world.read("mine/a.txt")).toBe("mine\n");
    expect(world.read("mine/b.txt")).toBe("b edited\n");
  });
});

describe("auto-fetch", () => {
  test("notices new commits, once for two worktrees, and waits for the interval", async () => {
    world.git("mine", "worktree", "add", "-q", "../tree", "-b", "other");
    world.theyPush("d.txt", "d\n");
    const directories = [join(world.base, "mine"), join(world.base, "tree"), world.base];
    expect(await fetchDue(directories, 60_000)).toHaveLength(1);
    expect((await readStatus(await world.repo())).behind).toBe(1);
    expect(fetchState(await findRepo(join(world.base, "tree"))).lastFetchedAt).not.toBeNull();
    expect(await fetchDue(directories, 60_000)).toHaveLength(0);
    expect(existsSync(join(world.base, "mine/.git/FETCH_HEAD"))).toBe(false);
  });

  test("pauses on an auth error until a manual fetch works", async () => {
    const repo = await world.repo();
    const url = world.git("mine", "remote", "get-url", "origin");
    world.git("mine", "remote", "set-url", "origin", "ssh://nowhere/x");
    world.git("mine", "config", "core.sshCommand", "echo 'Permission denied (publickey).' >&2; false");
    expect(await fetchDue([repo.root], 0)).toHaveLength(0);
    expect(fetchState(repo)).toMatchObject({ autoFetchPaused: true });
    expect(fetchState(repo).fetchError).toContain("Permission denied");
    world.git("mine", "remote", "set-url", "origin", url);
    expect(await fetchDue([repo.root], 0)).toHaveLength(0);
    await fetchAll(repo);
    expect(fetchState(repo)).toMatchObject({ autoFetchPaused: false, fetchError: null });
  });
});
