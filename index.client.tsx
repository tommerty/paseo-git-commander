import type { RpcInput } from "@getpaseo/plugin";
import type {
  PluginButtonContentProps,
  PluginButtonRegistration,
  PluginClientContext,
} from "@getpaseo/plugin/client";
import { Dropdown } from "./client/dropdown";
import { headerLabel } from "./client/format";
import { GitSettings } from "./client/settings";
import { untilDone } from "./client/long-request";
import { forget, setState } from "./client/store";
import { remoteRpc, startRpc, type RemoteAction } from "./shared/contracts";

type Directory = Awaited<ReturnType<typeof subscribeToWorkspaces>>;
type Workspace = Directory["entries"][number];

const subscribeToWorkspaces = (client: PluginClientContext) =>
  client.paseo.workspaces.list({ subscribe: {} });

const SETTINGS_ID = "git";

const COMMANDS: ReadonlyArray<{ action: RemoteAction; title: string; icon: string }> = [
  { action: "fetch", title: "Git: Fetch", icon: "RefreshCw" },
  { action: "pull", title: "Git: Pull", icon: "ArrowDown" },
  { action: "push", title: "Git: Push", icon: "ArrowUp" },
  { action: "sync", title: "Git: Sync (pull, then push)", icon: "ArrowDownUp" },
];

export default function contribute(client: PluginClientContext) {
  const buttons = new Map<string, { button: PluginButtonRegistration<string>; label: string }>();
  let directory: Directory | null = null;
  let stopped = false;

  // One component for every button, so an open dropdown is not rebuilt.
  function Content(props: PluginButtonContentProps) {
    return <Dropdown {...props} onOpenSettings={() => client.openSettings(SETTINGS_ID)} />;
  }

  function remove(workspaceId: string) {
    buttons.get(workspaceId)?.button.remove();
    buttons.delete(workspaceId);
    forget(workspaceId);
  }

  function show(workspace: Workspace) {
    if (workspace.workspaceKind === "directory" || workspace.archivingAt)
      return remove(workspace.id);
    const git = workspace.gitRuntime;
    const label = headerLabel({
      branch: git?.currentBranch ?? null,
      ahead: git?.aheadOfOrigin ?? 0,
      behind: git?.behindOfOrigin ?? 0,
      dirty: git?.isDirty ?? false,
    });
    const existing = buttons.get(workspace.id);
    if (!existing) {
      const button = client.addHeaderButton({
        id: "git",
        workspaceId: workspace.id,
        button: {
          title: "Git Commander",
          icon: "GitBranch",
          label,
          behavior: { kind: "popover", Content },
        },
      }) as PluginButtonRegistration<string>;
      buttons.set(workspace.id, { button, label });
    } else if (existing.label !== label) {
      existing.button.update({ label });
      existing.label = label;
    }
  }

  async function follow() {
    const found = await subscribeToWorkspaces(client);
    if (stopped) return void found.subscription.release();
    directory = found;
    found.subscription.subscribe({
      // Arrives first, and again after a reconnect.
      snapshot({ entries }) {
        const current = new Set(entries.map((workspace) => workspace.id));
        for (const id of [...buttons.keys()]) if (!current.has(id)) remove(id);
        entries.forEach(show);
      },
      update(message) {
        if (message.type !== "workspace_update") return;
        if (message.payload.kind === "upsert") show(message.payload.workspace);
        else remove(message.payload.id);
      },
    });
  }
  follow().catch((error) => console.error("Git Commander could not list workspaces", error));
  client
    .rpc(startRpc, {})
    .catch((error) => console.error("Git Commander could not start auto-fetch", error));

  client.addSettingsScreen({
    id: SETTINGS_ID,
    title: "Git",
    icon: "GitBranch",
    Component: GitSettings,
  });
  for (const { action, title, icon } of COMMANDS)
    client.addCommandCenterItem({
      id: `git-${action}`,
      title,
      icon,
      context: "workspace",
      async onSelect({ workspace, rpc }) {
        if (workspace.status === "running" && (action === "pull" || action === "sync"))
          throw new Error("An agent is running here. Use the Git button to confirm.");
        const outcome = await untilDone(
          (input: RpcInput<typeof remoteRpc>) => rpc(remoteRpc, input),
          { workspaceId: workspace.id, action },
        );
        if (outcome.kind === "done") return;
        // The dropdown shows the choices the next time it opens.
        setState(workspace.id, { notice: { outcome, retry: { remote: action } } });
        throw new Error(
          outcome.kind === "failed" ? outcome.message : "This needs a decision. Open the Git button.",
        );
      },
    });

  return () => {
    stopped = true;
    for (const id of [...buttons.keys()]) remove(id);
    void directory?.subscription.release();
  };
}
