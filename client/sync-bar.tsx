import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { Pressable, Text, View } from "react-native";
import type { GitStatus } from "../shared/contracts";
import { primaryAction, timeAgo } from "./format";
import { Button, isHovered, sizes } from "./parts";
import type { Git } from "./use-git";

interface SyncBarProps {
  theme: PluginTheme;
  status: GitStatus;
  git: Git;
  onOpenBranches(): void;
  onOpenSettings(): void;
}

function fetchedText(status: GitStatus): string {
  if (!status.hasRemote) return "No remote";
  if (status.autoFetchPaused) return "Auto-fetch paused";
  if (status.fetchError) return "Fetch failed";
  if (status.lastFetchedAt === null) return "Not fetched yet";
  const ago = timeAgo(status.lastFetchedAt);
  return ago === "now" ? "Fetched just now" : `Fetched ${ago} ago`;
}

export function SyncBar({ theme, status, git, onOpenBranches, onOpenSettings }: SyncBarProps) {
  const { colors } = theme;
  const { sm, base } = sizes(theme);
  const primary = primaryAction(status);
  const working = git.busy !== null || status.operation !== null;
  const fetching = status.operation === "Fetching…" || git.busy === "fetch";
  const canSync = status.branch !== null && status.hasRemote && !status.inProgress;
  return (
    <View style={{ gap: 8, padding: 12, borderBottomWidth: 1, borderBottomColor: colors.border }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Branch ${status.branch ?? "detached"}. Switch branch`}
          disabled={working}
          onPress={onOpenBranches}
          style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 6 }}
        >
          <Icon name="GitBranch" size={14} color={colors.foregroundMuted} />
          <Text
            numberOfLines={1}
            style={{ color: colors.foreground, fontSize: base, fontWeight: "600", flexShrink: 1 }}
          >
            {status.branch ?? "No branch checked out"}
          </Text>
          <Icon name="ChevronDown" size={14} color={colors.foregroundMuted} />
        </Pressable>
        <Text style={{ color: status.fetchError ? colors.statusWarning : colors.foregroundMuted, fontSize: sm }}>
          {fetchedText(status)}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Git Commander settings"
          hitSlop={8}
          onPress={onOpenSettings}
          style={(state) => ({ padding: 2, opacity: isHovered(state) ? 0.7 : 1 })}
        >
          <Icon name="Settings" size={14} color={colors.foregroundMuted} />
        </Pressable>
      </View>

      {primary ? (
        <Button
          theme={theme}
          tone={primary.action === "abort" ? "danger" : "primary"}
          icon={primary.icon}
          label={status.operation ?? primary.label}
          busy={working}
          onPress={() => git.remote(primary.action)}
        />
      ) : null}

      <View style={{ flexDirection: "row", gap: 8 }}>
        <Button
          theme={theme}
          grow
          icon="RefreshCw"
          label="Fetch"
          // The big button shows progress when there is one.
          busy={fetching && !primary}
          disabled={working || !status.hasRemote}
          onPress={() => git.remote("fetch")}
        />
        <Button
          theme={theme}
          grow
          icon="ArrowDown"
          label={status.behind > 0 ? `Pull ${status.behind}` : "Pull"}
          disabled={working || !canSync || status.behind === 0}
          onPress={() => git.remote("pull")}
        />
        <Button
          theme={theme}
          grow
          icon="ArrowUp"
          label={status.ahead > 0 ? `Push ${status.ahead}` : "Push"}
          accessibilityLabel={status.behind > 0 ? "Push. Pull first, or use Sync" : undefined}
          disabled={
            working ||
            !canSync ||
            status.behind > 0 ||
            (status.remoteBranch !== null && status.ahead === 0)
          }
          onPress={() => git.remote("push")}
        />
      </View>

      {status.operation && !primary && !fetching ? (
        <Text style={{ color: colors.foregroundMuted, fontSize: sm }}>{status.operation}</Text>
      ) : null}
      {status.behind > 0 && status.ahead > 0 && !status.inProgress ? (
        <Text style={{ color: colors.foregroundMuted, fontSize: sm }}>
          Sync pulls before it pushes
          {status.fileCount > 0 ? " and keeps your uncommitted edits." : "."}
        </Text>
      ) : null}
      {status.fetchError ? (
        <Text numberOfLines={2} style={{ color: colors.statusWarning, fontSize: sm }}>
          {status.fetchError}
        </Text>
      ) : null}
    </View>
  );
}
