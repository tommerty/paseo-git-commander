import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { FlatList, Icon, TextInput } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Text, View } from "react-native";
import { branchesRpc, historyRpc, type Stash } from "../shared/contracts";
import { plural, timeAgo } from "./format";
import { Button, Empty, IconButton, Row, sizes } from "./parts";
import type { Git } from "./use-git";

interface ListProps {
  theme: PluginTheme;
  workspaceId: string;
  git: Git;
  working: boolean;
}

const LIST = { flex: 1, minHeight: 0 } as const;

export function History({
  theme,
  workspaceId,
  git,
  working,
  onOpenCommit,
}: ListProps & { onOpenCommit(sha: string): void }) {
  const { colors } = theme;
  const { sm, base } = sizes(theme);
  const load = useRpc(historyRpc);
  const { data, error } = useQuery({
    queryKey: [workspaceId, "history"],
    queryFn: () => load({ workspaceId }),
    refetchInterval: 5000,
  });
  if (!data) return <Empty theme={theme}>{error ? error.message : "Loading…"}</Empty>;
  if (data.commits.length === 0) return <Empty theme={theme}>No commits yet.</Empty>;
  return (
    <FlatList
      style={LIST}
      contentContainerStyle={{ paddingHorizontal: 12, paddingVertical: 6 }}
      data={data.commits}
      keyExtractor={(commit) => commit.sha}
      renderItem={({ item, index }) => (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Row theme={theme} label={`${item.subject}. Open diff`} onPress={() => onOpenCommit(item.sha)}>
            <View style={{ width: 14 }}>
              {item.unpushed ? <Icon name="ArrowUp" size={14} color={colors.accent} /> : null}
            </View>
            <View style={{ flex: 1 }}>
              <Text numberOfLines={1} style={{ color: colors.foreground, fontSize: base }}>
                {item.subject}
              </Text>
              <Text numberOfLines={1} style={{ color: colors.foregroundMuted, fontSize: sm }}>
                {item.sha.slice(0, 7)} · {item.author}
              </Text>
            </View>
            <Text style={{ color: colors.foregroundMuted, fontSize: sm }}>{timeAgo(item.time)}</Text>
          </Row>
          {index === 0 && item.unpushed && !item.isMerge ? (
            <Button theme={theme} label="Undo" disabled={working} onPress={() => git.undo(item.sha)} />
          ) : null}
        </View>
      )}
    />
  );
}

export function Stashes({
  theme,
  stashes,
  git,
  working,
}: Omit<ListProps, "workspaceId"> & { stashes: readonly Stash[] }) {
  const { colors } = theme;
  const { sm, base } = sizes(theme);
  if (stashes.length === 0)
    return <Empty theme={theme}>No stashes. They set edits aside so you can switch branch.</Empty>;
  return (
    <FlatList
      style={LIST}
      contentContainerStyle={{ padding: 12, gap: 8 }}
      data={stashes}
      keyExtractor={(stash) => stash.sha}
      renderItem={({ item }) => (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <View style={{ flex: 1 }}>
            <Text numberOfLines={1} style={{ color: colors.foreground, fontSize: base }}>
              {item.label}
            </Text>
            <Text numberOfLines={1} style={{ color: colors.foregroundMuted, fontSize: sm }}>
              {[
                item.branch ? `From ${item.branch}` : null,
                item.fileCount === null ? null : plural(item.fileCount, "file"),
                timeAgo(item.time),
              ]
                .filter(Boolean)
                .join(" · ")}
            </Text>
          </View>
          <Button
            theme={theme}
            label="Restore"
            disabled={working}
            onPress={() => git.stash("restore", item.sha)}
          />
          <IconButton
            theme={theme}
            icon="Trash2"
            label={`Delete stash ${item.label}`}
            disabled={working}
            onPress={() => git.deleteStash(item.sha)}
          />
        </View>
      )}
    />
  );
}

export function Branches({
  theme,
  workspaceId,
  git,
  working,
  onClose,
}: ListProps & { onClose(): void }) {
  const { colors } = theme;
  const { sm, base } = sizes(theme);
  const [filter, setFilter] = useState("");
  const load = useRpc(branchesRpc);
  const { data, error } = useQuery({
    queryKey: [workspaceId, "branches"],
    queryFn: () => load({ workspaceId }),
  });
  const typed = filter.trim();
  const shown = data?.branches.filter((branch) =>
    branch.name.toLowerCase().includes(typed.toLowerCase()),
  );
  const exists = data?.branches.some((branch) => branch.name === typed);
  return (
    <View style={LIST}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, padding: 12 }}>
        <IconButton theme={theme} icon="ChevronLeft" label="Back" onPress={onClose} />
        <TextInput
          accessibilityLabel="Find or name a branch"
          placeholder="Find a branch, or name a new one"
          placeholderTextColor={colors.foregroundMuted}
          autoCapitalize="none"
          autoCorrect={false}
          value={filter}
          onChangeText={setFilter}
          style={{
            flex: 1,
            height: 32,
            paddingHorizontal: 8,
            borderWidth: 1,
            borderRadius: 6,
            borderColor: colors.border,
            backgroundColor: colors.surface0,
            color: colors.foreground,
            fontSize: base,
          }}
        />
        <Button
          theme={theme}
          icon="Plus"
          label="New"
          accessibilityLabel={`Create branch ${typed}`}
          disabled={working || !typed || exists !== false}
          onPress={() => git.switchTo({ name: typed, remote: null }, { create: true })}
        />
      </View>
      {shown ? (
        <FlatList
          style={LIST}
          contentContainerStyle={{ paddingHorizontal: 12, paddingBottom: 8 }}
          data={shown}
          keyExtractor={(branch) => `${branch.remote ?? ""}/${branch.name}`}
          ListEmptyComponent={
            <Text style={{ color: colors.foregroundMuted, fontSize: base }}>
              No match. Press New to create it from here.
            </Text>
          }
          renderItem={({ item }) => (
            <Row
              theme={theme}
              label={`Switch to ${item.name}`}
              disabled={working || item.inUse}
              onPress={
                item.current
                  ? onClose
                  : () => git.switchTo({ name: item.name, remote: item.remote })
              }
            >
              <View style={{ width: 14 }}>
                {item.current ? <Icon name="Check" size={14} color={colors.accent} /> : null}
              </View>
              <Text numberOfLines={1} style={{ flex: 1, color: colors.foreground, fontSize: base }}>
                {item.name}
              </Text>
              <Text style={{ color: colors.foregroundMuted, fontSize: sm }}>
                {item.inUse
                  ? "in another worktree"
                  : item.remote
                    ? item.remote
                    : [item.behind ? `↓${item.behind}` : "", item.ahead ? `↑${item.ahead}` : ""]
                        .filter(Boolean)
                        .join(" ")}
              </Text>
            </Row>
          )}
        />
      ) : (
        <Empty theme={theme}>{error ? error.message : "Loading…"}</Empty>
      )}
    </View>
  );
}
