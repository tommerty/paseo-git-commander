import { defineRpc } from "@getpaseo/plugin";
import { z, type ZodType } from "zod";

const workspace = z.object({ workspaceId: z.string().min(1) });

export const changedFileSchema = z.object({
  path: z.string(),
  /** The old path of a rename. */
  origPath: z.string().nullable(),
  kind: z.enum(["added", "modified", "deleted", "renamed", "untracked", "conflicted"]),
  additions: z.number().nullable(),
  deletions: z.number().nullable(),
});
export type ChangedFile = z.infer<typeof changedFileSchema>;

export const statusSchema = z.object({
  /** Null when HEAD is detached. */
  branch: z.string().nullable(),
  hasCommits: z.boolean(),
  hasRemote: z.boolean(),
  /** The remote copy this branch pushes to, such as `origin/main`. Null until published. */
  remoteBranch: z.string().nullable(),
  ahead: z.number(),
  behind: z.number(),
  files: z.array(changedFileSchema),
  /** Counts every change, including those left out of `files`. */
  fileCount: z.number(),
  inProgress: z.enum(["merge", "rebase", "other"]).nullable(),
  /** The last commit is not on any remote, so amending or undoing it is safe. */
  lastCommitUnpushed: z.boolean(),
  lastFetchedAt: z.number().nullable(),
  fetchError: z.string().nullable(),
  autoFetchPaused: z.boolean(),
  /** What a running operation is doing, whichever client started it. */
  operation: z.string().nullable(),
});
export type GitStatus = z.infer<typeof statusSchema>;

/** Expected outcomes are values, so the dropdown can offer the next step. */
export const outcomeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("done"), message: z.string() }),
  /** Commits on both sides conflict. Nothing was changed. */
  z.object({ kind: z.literal("conflicts"), files: z.array(z.string()) }),
  /** Incoming commits touch files with uncommitted edits. Nothing was changed. */
  z.object({ kind: z.literal("overlap"), files: z.array(z.string()) }),
  /** Local edits stop a branch switch. Nothing was changed. */
  z.object({ kind: z.literal("blocked"), message: z.string() }),
  z.object({ kind: z.literal("failed"), message: z.string() }),
]);
export type Outcome = z.infer<typeof outcomeSchema>;

/**
 * For work that can outlast a request, such as a signature waiting for approval. A null result
 * means it is still running: send the same job ID again.
 */
const jobInput = workspace.extend({ job: z.string().min(1) });
const jobOutput = <Result extends ZodType>(result: Result) => z.object({ result: result.nullable() });

export const statusRpc = defineRpc({ name: "git.status", input: workspace, output: statusSchema });

/** Tells the daemon half an app is here, which starts auto-fetch. */
export const startRpc = defineRpc({
  name: "git.start",
  input: z.object({}),
  output: z.object({}),
});

export const remoteRpc = defineRpc({
  name: "git.remote",
  input: jobInput.extend({
    action: z.enum(["fetch", "pull", "push", "sync", "mergeAndResolve", "abort"]),
  }),
  output: jobOutput(outcomeSchema),
});
export type RemoteAction = z.infer<typeof remoteRpc.input>["action"];

export const commitRpc = defineRpc({
  name: "git.commit",
  input: jobInput.extend({
    paths: z.array(z.string()),
    message: z.string(),
    amend: z.boolean(),
  }),
  output: jobOutput(outcomeSchema),
});

const generatedMessageSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("done"), message: z.string(), model: z.string() }),
  z.object({ kind: z.literal("failed"), message: z.string() }),
]);
export type GeneratedMessage = z.infer<typeof generatedMessageSchema>;

/** Writes a commit message with one of the host's models. Commits nothing. */
export const generateRpc = defineRpc({
  name: "git.generate",
  input: jobInput.extend({ paths: z.array(z.string()), amend: z.boolean() }),
  output: jobOutput(generatedMessageSchema),
});

export const undoRpc = defineRpc({
  name: "git.undo",
  input: workspace.extend({ sha: z.string() }),
  output: z.object({ outcome: outcomeSchema, message: z.string() }),
});

export const discardRpc = defineRpc({
  name: "git.discard",
  input: workspace.extend({ paths: z.array(z.string()).min(1) }),
  output: outcomeSchema,
});

export const commitSchema = z.object({
  sha: z.string(),
  subject: z.string(),
  author: z.string(),
  time: z.number(),
  unpushed: z.boolean(),
  isMerge: z.boolean(),
});
export const historyRpc = defineRpc({
  name: "git.history",
  input: workspace,
  output: z.object({ commits: z.array(commitSchema) }),
});

export const branchSchema = z.object({
  name: z.string(),
  /** The remote of a branch with no local copy yet. */
  remote: z.string().nullable(),
  current: z.boolean(),
  ahead: z.number(),
  behind: z.number(),
  /** Checked out in another worktree, so it cannot be checked out here. */
  inUse: z.boolean(),
});
export type Branch = z.infer<typeof branchSchema>;
export const branchesRpc = defineRpc({
  name: "git.branches",
  input: workspace,
  output: z.object({ branches: z.array(branchSchema) }),
});

export const switchRpc = defineRpc({
  name: "git.switch",
  input: jobInput.extend({
    name: z.string().min(1),
    remote: z.string().nullable(),
    create: z.boolean(),
    stash: z.boolean(),
  }),
  output: jobOutput(outcomeSchema),
});

export const stashSchema = z.object({
  sha: z.string(),
  label: z.string(),
  branch: z.string().nullable(),
  /** Made by Stash and switch. */
  ours: z.boolean(),
  time: z.number(),
  fileCount: z.number().nullable(),
});
export type Stash = z.infer<typeof stashSchema>;
export const stashesRpc = defineRpc({
  name: "git.stashes",
  input: workspace,
  output: z.object({ stashes: z.array(stashSchema) }),
});

export const stashRpc = defineRpc({
  name: "git.stash",
  input: workspace.extend({
    action: z.enum(["save", "restore", "delete"]),
    sha: z.string().nullable(),
  }),
  output: outcomeSchema,
});
