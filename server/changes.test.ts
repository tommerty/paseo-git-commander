import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { changeStash, listBranches, listStashes, switchBranch } from "./branches";
import { commit, discard, readHistory, undoLastCommit } from "./commit";
import { findRepo } from "./git";
import { readStatus } from "./status";
import { mergeAndResolve, sync } from "./sync";
import { createWorld, isolateGit, type World } from "./test-repo";

let world: World;
beforeAll(isolateGit);
beforeEach(() => void (world = createWorld()));
afterEach(() => world.cleanup());

const committed = () => world.git("mine", "-c", "core.quotePath=false", "show", "--format=", "--name-status", "HEAD").split("\n");
const porcelain = () => world.git("mine", "status", "--porcelain");

describe("commit", () => {
  test("takes only the ticked files and leaves others staged", async () => {
    world.write("mine/a.txt", "a2\n");
    world.write("mine/b.txt", "b2\n");
    world.git("mine", "add", "b.txt");
    world.write("mine/späce file.txt", "new\n");
    const repo = await world.repo();
    const outcome = await commit(repo, {
      paths: ["a.txt", "späce file.txt"],
      message: "#1 two files",
      amend: false,
    });
    expect(outcome).toEqual({ kind: "done", message: "Committed 2 files" });
    expect(committed()).toEqual(["M\ta.txt", "A\tspäce file.txt"]);
    expect(world.git("mine", "log", "-1", "--format=%s")).toBe("#1 two files");
    expect(porcelain()).toBe("M  b.txt");
  });

  test("handles staged renames, staged deletions and glob characters", async () => {
    world.git("mine", "mv", "a.txt", "moved.txt");
    world.git("mine", "rm", "-q", "b.txt");
    world.write("mine/[x]*.txt", "glob\n");
    world.write("mine/x.txt", "not ticked\n");
    const outcome = await commit(await world.repo(), {
      paths: ["moved.txt", "b.txt", "[x]*.txt"],
      message: "Move",
      amend: false,
    });
    expect(outcome.kind).toBe("done");
    expect(committed().sort()).toEqual(["A\t[x]*.txt", "D\tb.txt", "R100\ta.txt\tmoved.txt"]);
    expect(porcelain()).toBe("?? x.txt");
  });

  test("makes the first commit of a repository", async () => {
    mkdirSync(join(world.base, "empty"));
    world.git("empty", "init", "-q");
    world.write("empty/one.txt", "1\n");
    world.write("empty/two.txt", "2\n");
    const repo = await findRepo(join(world.base, "empty"));
    expect((await readStatus(repo)).hasCommits).toBe(false);
    const outcome = await commit(repo, { paths: ["one.txt"], message: "First", amend: false });
    expect(outcome.kind).toBe("done");
    expect(world.git("empty", "ls-files")).toBe("one.txt");
  });

  test("amends an unpushed commit and refuses a pushed one", async () => {
    const repo = await world.repo();
    expect((await commit(repo, { paths: [], message: "x", amend: true })).kind).toBe("failed");
    world.commitFile("mine", "c.txt", "c\n");
    world.write("mine/a.txt", "a2\n");
    const outcome = await commit(repo, { paths: ["a.txt"], message: "Better", amend: true });
    expect(outcome.kind).toBe("done");
    expect(committed()).toEqual(["M\ta.txt", "A\tc.txt"]);
    expect(world.git("mine", "log", "-1", "--format=%s")).toBe("Better");
    expect((await commit(repo, { paths: [], message: "Reworded", amend: true })).kind).toBe("done");
    expect(world.git("mine", "log", "-1", "--format=%s")).toBe("Reworded");
  });

  test("finishes a merge only when markers are gone, without sweeping in other edits", async () => {
    world.commitFile("mine", "a.txt", "mine\n");
    world.theyPush("a.txt", "theirs\n");
    world.write("mine/b.txt", "unrelated\n");
    const repo = await world.repo();
    await sync(repo, { pull: true, push: true, integrate: "merge" });
    await mergeAndResolve(repo);
    const input = { paths: ["a.txt"], message: "Merge", amend: false };
    expect((await commit(repo, input)).kind).toBe("failed");
    world.write("mine/a.txt", "both\n");
    expect((await commit(repo, { ...input, paths: ["b.txt"] })).kind).toBe("failed");
    expect(await commit(repo, input)).toEqual({ kind: "done", message: "Committed the merge" });
    expect(porcelain()).toBe(" M b.txt");
  });
});

test("undo returns the changes and message, and refuses pushed commits", async () => {
  const repo = await world.repo();
  const pushed = world.git("mine", "rev-parse", "HEAD");
  expect((await undoLastCommit(repo, pushed)).outcome.kind).toBe("failed");
  world.commitFile("mine", "c.txt", "c\n");
  const [latest] = await readHistory(repo);
  expect(latest).toMatchObject({ subject: "Change c.txt", unpushed: true });
  expect((await undoLastCommit(repo, pushed)).outcome.kind).toBe("failed");
  const result = await undoLastCommit(repo, latest.sha);
  expect(result).toMatchObject({ outcome: { kind: "done" }, message: "Change c.txt" });
  expect(world.git("mine", "rev-parse", "HEAD")).toBe(pushed);
  expect(world.read("mine/c.txt")).toBe("c\n");
});

test("discard touches only the chosen files", async () => {
  world.write("mine/a.txt", "edited\n");
  world.write("mine/b.txt", "keep\n");
  world.write("mine/new.txt", "new\n");
  world.write("mine/staged.txt", "new\n");
  world.git("mine", "add", "staged.txt");
  world.write("mine/other.txt", "keep\n");
  world.write("mine/*.txt", "a pattern that must not match the others\n");
  const outcome = await discard(await world.repo(), ["a.txt", "new.txt", "staged.txt", "*.txt"]);
  expect(outcome.kind).toBe("done");
  expect(world.read("mine/a.txt")).toBe("a\n");
  expect(porcelain()).toBe(" M b.txt\n?? other.txt");
  expect(existsSync(join(world.base, "mine/new.txt"))).toBe(false);
  expect((await discard(await world.repo(), ["../remote.git/HEAD"])).kind).toBe("failed");
});

test("status reports kinds and line counts", async () => {
  world.write("mine/a.txt", "a\nmore\n");
  world.git("mine", "mv", "b.txt", "c.txt");
  world.write("mine/new.txt", "new\n");
  const { files } = await readStatus(await world.repo());
  expect(files).toEqual([
    { path: "a.txt", origPath: null, kind: "modified", additions: 1, deletions: 0 },
    { path: "c.txt", origPath: "b.txt", kind: "renamed", additions: 0, deletions: 0 },
    { path: "new.txt", origPath: null, kind: "untracked", additions: null, deletions: null },
  ]);
});

describe("branches and stashes", () => {
  const to = { remote: null, create: false, stash: false };

  test("a blocked switch changes nothing, then stashes and restores", async () => {
    const repo = await world.repo();
    expect((await switchBranch(repo, { ...to, name: "feat/y", create: true })).kind).toBe("done");
    world.commitFile("mine", "a.txt", "on feature\n");
    world.write("mine/a.txt", "editing\n");
    world.write("mine/new.txt", "new\n");
    expect((await switchBranch(repo, { ...to, name: "main" })).kind).toBe("blocked");
    expect(world.read("mine/a.txt")).toBe("editing\n");

    expect((await switchBranch(repo, { ...to, name: "main", stash: true })).kind).toBe("done");
    expect(porcelain()).toBe("");
    expect(world.read("mine/a.txt")).toBe("a\n");
    const [stash] = await listStashes(repo);
    expect(stash).toMatchObject({ branch: "feat/y", ours: true, fileCount: 2 });

    await switchBranch(repo, { ...to, name: "feat/y" });
    expect(await changeStash(repo, "restore", stash.sha)).toEqual({ kind: "done", message: "Restored the stash" });
    expect(world.read("mine/a.txt")).toBe("editing\n");
    expect(world.read("mine/new.txt")).toBe("new\n");
    expect(await listStashes(repo)).toEqual([]);
  });

  test("a failed stash-and-switch puts the edits back", async () => {
    world.write("mine/a.txt", "editing\n");
    const outcome = await switchBranch(await world.repo(), { ...to, name: "missing", stash: true });
    expect(outcome.kind).toBe("failed");
    expect(world.read("mine/a.txt")).toBe("editing\n");
    expect(world.git("mine", "stash", "list")).toBe("");
  });

  test("lists remote-only branches, checks them out, and rejects bad names", async () => {
    world.git("theirs", "push", "-q", "origin", "main:fix/header");
    const repo = await world.repo();
    world.git("mine", "fetch", "-q");
    const branches = await listBranches(repo);
    expect(branches.map(({ name, remote, current }) => [name, remote, current])).toEqual([
      ["main", null, true],
      ["fix/header", "origin", false],
    ]);
    expect((await switchBranch(repo, { ...to, name: "fix/header", remote: "origin" })).kind).toBe("done");
    expect((await readStatus(repo)).remoteBranch).toBe("origin/fix/header");
    expect((await switchBranch(repo, { ...to, name: "--orphan", create: true })).kind).toBe("failed");
  });

  test("deletes the chosen stash even when newer ones exist", async () => {
    const repo = await world.repo();
    world.write("mine/a.txt", "first\n");
    await changeStash(repo, "save", null);
    const [first] = await listStashes(repo);
    world.write("mine/a.txt", "second\n");
    await changeStash(repo, "save", null);
    expect((await changeStash(repo, "delete", first.sha)).kind).toBe("done");
    const left = await listStashes(repo);
    expect(left).toHaveLength(1);
    expect(left[0].sha).not.toBe(first.sha);
  });
});
