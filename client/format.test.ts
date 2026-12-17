import { expect, test } from "vitest";
import type { GitStatus } from "../shared/contracts";
import { headerLabel, primaryAction, timeAgo } from "./format";

const clean: GitStatus = {
  branch: "main",
  hasCommits: true,
  hasRemote: true,
  remoteBranch: "origin/main",
  ahead: 0,
  behind: 0,
  files: [],
  fileCount: 0,
  inProgress: null,
  lastCommitUnpushed: false,
  lastFetchedAt: null,
  fetchError: null,
  autoFetchPaused: false,
  operation: null,
};

test.each<[Partial<GitStatus>, string, string]>([
  [{ behind: 2 }, "pull", "Pull 2 commits"],
  [{ ahead: 1 }, "push", "Push 1 commit"],
  [{ ahead: 1, behind: 2 }, "sync", "Sync: pull 2, then push 1"],
  [{ remoteBranch: null }, "push", "Publish branch"],
  [{ ahead: 1, behind: 2, inProgress: "merge" }, "abort", "Abort merge"],
])("%j offers %s", (patch, action, label) => {
  expect(primaryAction({ ...clean, ...patch })).toMatchObject({ action, label });
});

test.each<[Partial<GitStatus>]>([
  [{}],
  [{ remoteBranch: null, hasRemote: false }],
  [{ branch: null, ahead: 1 }],
])("%j has no next step", (patch) => {
  expect(primaryAction({ ...clean, ...patch })).toBeNull();
});

test("header label", () => {
  expect(headerLabel({ branch: "main", ahead: 1, behind: 2, dirty: true })).toBe("main ↓2 ↑1 •");
  expect(headerLabel({ branch: null, ahead: 0, behind: 0, dirty: false })).toBe("detached");
  expect(headerLabel({ branch: "a".repeat(40), ahead: 0, behind: 0, dirty: false })).toHaveLength(24);
});

test("time ago", () => {
  expect([20_000, 120_000, 7_200_000, 200_000_000].map((ms) => timeAgo(0, ms))).toEqual([
    "now",
    "2m",
    "2h",
    "2d",
  ]);
});
