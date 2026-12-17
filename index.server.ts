import type { PluginServerContext } from "@getpaseo/plugin/server";
import { startAutoFetch } from "./server/auto-fetch";
import { changeStash, listBranches, listStashes, switchBranch } from "./server/branches";
import { commit, discard, readHistory, undoLastCommit } from "./server/commit";
import { fetchAll, fetchState } from "./server/fetch";
import { findRepo, writing, type Repo } from "./server/git";
import { awaitJob } from "./server/jobs";
import { generateMessage, type Paseo } from "./server/message";
import { readStatus } from "./server/status";
import { abort, guarded, mergeAndResolve, sync } from "./server/sync";
import {
  branchesRpc,
  commitRpc,
  discardRpc,
  generateRpc,
  historyRpc,
  remoteRpc,
  startRpc,
  stashesRpc,
  stashRpc,
  statusRpc,
  switchRpc,
  undoRpc,
} from "./shared/contracts";
import { gitSettings } from "./shared/settings";

export default function contribute(server: PluginServerContext) {
  const settings = server.registerSettings(gitSettings);
  const readSettings = async () => {
    const state = await settings.read();
    return state.status === "ready" ? state.values : gitSettings.schema.parse({});
  };

  const directories = new Map<string, string>();

  async function repoOf(paseo: Paseo, workspaceId: string): Promise<Repo> {
    let directory = directories.get(workspaceId);
    if (!directory) {
      const workspace = await paseo.workspaces.ref(workspaceId).refresh();
      if (!workspace) throw new Error("This workspace is not available.");
      directory = workspace.workspaceDirectory;
      directories.set(workspaceId, directory);
    }
    return findRepo(directory);
  }

  // Only handlers receive the Paseo client, so auto-fetch starts when the first app connects.
  // It keeps running after that app closes.
  let stopAutoFetch: (() => void) | null = null;
  server.handle(startRpc, (_input, { paseo }) => {
    stopAutoFetch ??= startAutoFetch({
      async intervalMs() {
        const { autoFetch, intervalMinutes } = await readSettings();
        return autoFetch ? intervalMinutes * 60_000 : null;
      },
      async listDirectories() {
        const found: string[] = [];
        let cursor: string | undefined;
        do {
          const { entries, pageInfo } = await paseo.workspaces.list({ page: { limit: 200, cursor } });
          for (const entry of entries)
            if (entry.workspaceKind !== "directory" && !entry.archivingAt)
              found.push(entry.workspaceDirectory);
          cursor = pageInfo.nextCursor ?? undefined;
        } while (cursor);
        return found;
      },
    });
    return {};
  });

  server.handle(statusRpc, async ({ workspaceId }, { paseo }) => {
    const repo = await repoOf(paseo, workspaceId);
    return { ...(await readStatus(repo)), ...fetchState(repo) };
  });

  const asJob = (job: string, task: () => ReturnType<typeof commit>) =>
    awaitJob(job, () => guarded(task));

  server.handle(remoteRpc, ({ job, workspaceId, action }, { paseo }) =>
    asJob(job, async () => {
      const repo = await repoOf(paseo, workspaceId);
      if (action === "fetch")
        return writing(repo, "Fetching…", async () => {
          await fetchAll(repo);
          return { kind: "done", message: "Fetched" };
        });
      if (action === "mergeAndResolve") return mergeAndResolve(repo);
      if (action === "abort") return abort(repo);
      const { integrate } = await readSettings();
      return sync(repo, { pull: action !== "push", push: action !== "pull", integrate });
    }),
  );

  server.handle(commitRpc, ({ job, workspaceId, ...input }, { paseo }) =>
    asJob(job, async () => commit(await repoOf(paseo, workspaceId), input)),
  );
  server.handle(generateRpc, ({ job, ...input }, { paseo }) =>
    awaitJob(job, async () => {
      const { messageModel } = await readSettings();
      const repo = await repoOf(paseo, input.workspaceId);
      return generateMessage(paseo, repo, { ...input, chosen: messageModel });
    }),
  );
  server.handle(undoRpc, async ({ workspaceId, sha }, { paseo }) =>
    undoLastCommit(await repoOf(paseo, workspaceId), sha),
  );
  server.handle(discardRpc, ({ workspaceId, paths }, { paseo }) =>
    guarded(async () => discard(await repoOf(paseo, workspaceId), paths)),
  );
  server.handle(historyRpc, async ({ workspaceId }, { paseo }) => ({
    commits: await readHistory(await repoOf(paseo, workspaceId)),
  }));
  server.handle(branchesRpc, async ({ workspaceId }, { paseo }) => ({
    branches: await listBranches(await repoOf(paseo, workspaceId)),
  }));
  server.handle(switchRpc, ({ job, workspaceId, ...input }, { paseo }) =>
    asJob(job, async () => switchBranch(await repoOf(paseo, workspaceId), input)),
  );
  server.handle(stashesRpc, async ({ workspaceId }, { paseo }) => ({
    stashes: await listStashes(await repoOf(paseo, workspaceId)),
  }));
  server.handle(stashRpc, ({ workspaceId, action, sha }, { paseo }) =>
    guarded(async () => changeStash(await repoOf(paseo, workspaceId), action, sha)),
  );

  return () => stopAutoFetch?.();
}
