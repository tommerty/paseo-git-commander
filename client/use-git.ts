import { useRpc, useWorkspace } from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/ui";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import {
  commitRpc,
  discardRpc,
  generateRpc,
  remoteRpc,
  stashRpc,
  switchRpc,
  undoRpc,
  type ChangedFile,
  type GeneratedMessage,
  type GitStatus,
  type Outcome,
  type RemoteAction,
} from "../shared/contracts";
import { changesKey, filesToDescribe } from "./auto-message";
import { untilDone } from "./long-request";
import { getState, setState, type Notice } from "./store";

export interface Confirm {
  title: string;
  detail: string;
  label: string;
  onConfirm(): void;
}

const CHANGES_FILES: ReadonlySet<RemoteAction> = new Set(["pull", "sync", "mergeAndResolve"]);

/** Every change the dropdown can make, with confirmation, progress and errors in one place. */
export function useGit(workspaceId: string) {
  const queries = useQueryClient();
  const toast = useToast();
  const agentRunning = useWorkspace(workspaceId, (workspace) => workspace.status) === "running";
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const callRemote = useRpc(remoteRpc);
  const callCommit = useRpc(commitRpc);
  const callGenerate = useRpc(generateRpc);
  const callUndo = useRpc(undoRpc);
  const callDiscard = useRpc(discardRpc);
  const callSwitch = useRpc(switchRpc);
  const callStash = useRpc(stashRpc);

  async function run(
    name: string,
    task: () => Promise<Outcome>,
    retry?: Notice["retry"],
  ): Promise<boolean> {
    setBusy(name);
    setState(workspaceId, { notice: null });
    let outcome: Outcome;
    try {
      outcome = await task();
    } catch (error) {
      outcome = { kind: "failed", message: error instanceof Error ? error.message : String(error) };
    }
    setBusy(null);
    if (outcome.kind === "done") toast.show(outcome.message, { variant: "success" });
    else setState(workspaceId, { notice: { outcome, retry } });
    await queries.invalidateQueries({ queryKey: [workspaceId] });
    return outcome.kind === "done";
  }

  /** Asks first when an agent is working on the same files. */
  function whenSafe(label: string, task: () => void) {
    if (!agentRunning) return task();
    setConfirm({
      title: "An agent is running here",
      detail: "This changes files it may be working on.",
      label,
      onConfirm: task,
    });
  }

  function remote(action: RemoteAction) {
    const task = () =>
      void run(action, () => untilDone(callRemote, { workspaceId, action }), { remote: action });
    if (action === "abort")
      setConfirm({
        title: "Abort?",
        detail: "This drops any conflict fixes you have made and goes back to before it started.",
        label: "Abort",
        onConfirm: task,
      });
    else if (CHANGES_FILES.has(action)) whenSafe("Continue", task);
    else task();
  }

  async function generate(files: readonly ChangedFile[], amend: boolean, automatic = false) {
    const key = changesKey(files, amend);
    const paths = files.map((file) => file.path);
    const { message: before } = getState(workspaceId);
    setState(workspaceId, { generating: true, generatedFor: key, ...(automatic ? {} : { notice: null }) });
    let result: GeneratedMessage;
    try {
      result = await untilDone(callGenerate, { workspaceId, paths, amend });
    } catch (error) {
      result = { kind: "failed", message: error instanceof Error ? error.message : String(error) };
    }
    setState(workspaceId, { generating: false });
    const now = getState(workspaceId);
    // Committed, or switched to or from amending, while it ran.
    if (now.generatedFor !== key || now.amend !== amend) return;
    if (result.kind === "failed") {
      // Nobody asked for this one, so don't cover the files with the reasons.
      if (automatic)
        toast.show("Couldn't write a commit message. Press Generate to see why.", { variant: "error" });
      else setState(workspaceId, { notice: { outcome: result } });
      return;
    }
    // Typing while it runs means the user would rather write it.
    if (now.message !== before) return;
    setState(workspaceId, { message: result.message, generated: result.message });
    if (!automatic) toast.show(`Written by ${result.model}`, { variant: "success" });
  }

  return {
    busy,
    confirm,
    dismissConfirm: () => setConfirm(null),
    remote,
    async commit(paths: string[]) {
      const { message, amend } = getState(workspaceId);
      const ok = await run("commit", () =>
        untilDone(callCommit, { workspaceId, paths, message, amend }),
      );
      if (ok) setState(workspaceId, {
          message: "",
          generated: "",
          generatedFor: "",
          amend: false,
          unticked: new Set(),
        });
    },
    /** Writes a message as the dropdown opens, if there is anything to write. */
    generateOnOpen(status: GitStatus) {
      const files = filesToDescribe(status, getState(workspaceId));
      if (files) void generate(files, false, true);
    },
    setAmend(amend: boolean) {
      const { message, generated } = getState(workspaceId);
      // An empty box keeps the last commit's message, so a generated one must not replace it.
      if (amend && message === generated) setState(workspaceId, { amend, message: "" });
      else setState(workspaceId, { amend, message: amend ? message : message || generated });
    },
    generate(files: readonly ChangedFile[], amend: boolean) {
      const before = getState(workspaceId);
      if (before.message.trim() && before.message !== before.generated)
        setConfirm({
          title: "Replace your message?",
          detail: "The commit message you typed is replaced by a generated one.",
          label: "Replace",
          onConfirm: () => void generate(files, amend),
        });
      else void generate(files, amend);
    },
    undo(sha: string) {
      void run("undo", async () => {
        const { outcome, message } = await callUndo({ workspaceId, sha });
        // Offer the old message again, but never replace one being written.
        if (outcome.kind === "done")
          setState(workspaceId, {
            tab: "changes",
            message: getState(workspaceId).message || message,
          });
        return outcome;
      });
    },
    discard(paths: string[], detail: string) {
      setConfirm({
        title: paths.length === 1 ? `Discard changes to ${paths[0]}?` : `Discard ${paths.length} files?`,
        detail: agentRunning ? `${detail} An agent is running here.` : detail,
        label: "Discard",
        onConfirm: () => void run("discard", () => callDiscard({ workspaceId, paths })),
      });
    },
    switchTo(
      target: { name: string; remote: string | null },
      options: { create?: boolean; stash?: boolean } = {},
    ) {
      const { create = false, stash = false } = options;
      const task = () =>
        void run("switch", () => untilDone(callSwitch, { workspaceId, ...target, create, stash }), {
          switchTo: target,
        });
      // A new branch starts from the current commit, so no file changes.
      if (create) task();
      else whenSafe("Switch", task);
    },
    stash(action: "save" | "restore", sha: string | null = null) {
      whenSafe("Continue", () => void run("stash", () => callStash({ workspaceId, action, sha })));
    },
    deleteStash(sha: string) {
      setConfirm({
        title: "Delete this stash?",
        detail: "Its changes can't be recovered.",
        label: "Delete",
        onConfirm: () => void run("stash", () => callStash({ workspaceId, action: "delete", sha })),
      });
    },
    /** Moves the edits out of the way and tries again. They wait in Stashes. */
    stashAndRetry(action: RemoteAction) {
      whenSafe("Continue", () =>
        void run(
          action,
          async () => {
            const saved = await callStash({ workspaceId, action: "save", sha: null });
            return saved.kind === "done" ? untilDone(callRemote, { workspaceId, action }) : saved;
          },
          { remote: action },
        ),
      );
    },
  };
}
export type Git = ReturnType<typeof useGit>;
