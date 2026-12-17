import { expect, test } from "vitest";
import type { GitStatus } from "../shared/contracts";
import { changesKey, filesToDescribe } from "./auto-message";
import { getState, type WorkspaceState } from "./store";

const file = { path: "a.ts", kind: "modified", additions: 1, deletions: 0 } as GitStatus["files"][number];
const status = { files: [file], inProgress: null } as unknown as GitStatus;
const empty = getState("none");

test("writes for the ticked files when the box is empty", () => {
  expect(filesToDescribe(status, empty)).toEqual([file]);
});

test("replaces its own message only when the changes differ", () => {
  const written = { ...empty, message: "Fix a", generated: "Fix a" };
  expect(filesToDescribe(status, { ...written, generatedFor: "older" })).toEqual([file]);
  expect(filesToDescribe(status, { ...written, generatedFor: changesKey([file], false) })).toBeNull();
});

test.each<[string, Partial<WorkspaceState>, Partial<GitStatus>]>([
  ["a typed message", { message: "Mine" }, {}],
  ["an edited message", { message: "Fix a, b", generated: "Fix a" }, {}],
  ["amending", { amend: true }, {}],
  ["one already being written", { generating: true }, {}],
  ["a box cleared on purpose", { generatedFor: changesKey([file], false) }, {}],
  ["nothing ticked", { unticked: new Set(["a.ts"]) }, {}],
  ["no changes", {}, { files: [] }],
  ["a merge", {}, { inProgress: "merge" }],
])("leaves %s alone", (_name, state, patch) => {
  expect(filesToDescribe({ ...status, ...patch }, { ...empty, ...state })).toBeNull();
});
