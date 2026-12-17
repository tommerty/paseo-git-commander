import type { PluginButtonContentProps } from "@getpaseo/plugin/client";
import { useRpc, useSettings, useWorkspaceLayout } from "@getpaseo/plugin/client";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Pressable, Text, useWindowDimensions, View } from "react-native";
import { stashesRpc, statusRpc } from "../shared/contracts";
import { gitSettings } from "../shared/settings";
import { Changes } from "./changes";
import { Branches, History, Stashes } from "./lists";
import { ConfirmView, NoticeView } from "./notice";
import { Button, Empty, sizes } from "./parts";
import { setState, useWorkspaceState, type Tab } from "./store";
import { SyncBar } from "./sync-bar";
import { useGit } from "./use-git";

/** Paseo's limit for a dropdown, less its border. */
const FRAME = { width: 418, height: 438, flexShrink: 1, minHeight: 0 } as const;
/**
 * Paseo clips a phone sheet at 80% of the window, including its title and safe area, but does not
 * tell the content. Without a height, long lists push the commit box out of reach.
 */
const SHEET_SHARE = 0.65;

type DropdownProps = PluginButtonContentProps & { onOpenSettings(): void };

export function Dropdown({ theme, layout, workspaceId, close, onOpenSettings }: DropdownProps) {
  const { colors } = theme;
  const { base } = sizes(theme);
  const { height: windowHeight } = useWindowDimensions();
  const git = useGit(workspaceId);
  const workspaceLayout = useWorkspaceLayout(workspaceId);
  const { tab, notice } = useWorkspaceState(workspaceId);
  const [choosingBranch, setChoosingBranch] = useState(false);
  const loadStatus = useRpc(statusRpc);
  const loadStashes = useRpc(stashesRpc);
  const { data: status, error, refetch, isFetchedAfterMount } = useQuery({
    queryKey: [workspaceId, "status"],
    queryFn: () => loadStatus({ workspaceId }),
    // Faster while something runs, so its progress shows.
    refetchInterval: (query) => (git.busy || query.state.data?.operation ? 500 : 2000),
  });
  const { data: stashData } = useQuery({
    queryKey: [workspaceId, "stashes"],
    queryFn: () => loadStashes({ workspaceId }),
  });
  const stashes = stashData?.stashes ?? [];
  const branch = status?.branch;
  useEffect(() => setChoosingBranch(false), [branch]);

  const settings = useSettings(gitSettings);
  const autoMessage = settings.status === "ready" ? settings.values.autoMessage : null;
  const opening = useRef(true);
  useEffect(() => {
    if (!opening.current) return;
    // Doing something else first means this is no longer the moment it opened.
    if (git.busy || autoMessage === false) opening.current = false;
    // Wait for a status read since it opened. The cached one can name files that are gone.
    else if (autoMessage && status && isFetchedAfterMount && !status.operation && tab === "changes" && !notice) {
      opening.current = false;
      git.generateOnOpen(status);
    }
  });

  function openTab(panelId: string, params?: Record<string, string>) {
    workspaceLayout.open({ panelId, params }, { placement: { type: "beside" } });
    // It would cover the tab.
    close();
  }

  let body: ReactNode;
  if (!status) {
    body = error ? (
      <View style={{ flex: 1, justifyContent: "center", padding: 16, gap: 12 }}>
        <Text style={{ color: colors.statusDanger, fontSize: base }}>{error.message}</Text>
        <Button theme={theme} label="Try again" onPress={() => void refetch()} />
      </View>
    ) : (
      <Empty theme={theme}>Reading the repository…</Empty>
    );
  } else {
    const shared = { theme, git, working: git.busy !== null || status.operation !== null };
    const tabs: Array<[Tab, string]> = [
      ["changes", status.fileCount > 0 ? `Changes (${status.fileCount})` : "Changes"],
      ["history", "History"],
      ["stashes", stashes.length > 0 ? `Stashes (${stashes.length})` : "Stashes"],
    ];
    let content: ReactNode;
    if (git.confirm)
      content = <ConfirmView theme={theme} confirm={git.confirm} onDismiss={git.dismissConfirm} />;
    else if (notice)
      content = <NoticeView theme={theme} notice={notice} git={git} workspaceId={workspaceId} />;
    else if (choosingBranch)
      content = (
        <Branches {...shared} workspaceId={workspaceId} onClose={() => setChoosingBranch(false)} />
      );
    else
      content = (
        <>
          <View
            accessibilityRole="tablist"
            style={{ flexDirection: "row", borderBottomWidth: 1, borderBottomColor: colors.border }}
          >
            {tabs.map(([id, label]) => (
              <Pressable
                key={id}
                accessibilityRole="tab"
                accessibilityState={{ selected: tab === id }}
                onPress={() => setState(workspaceId, { tab: id })}
                style={{
                  flex: 1,
                  alignItems: "center",
                  paddingVertical: 8,
                  borderBottomWidth: 2,
                  borderBottomColor: tab === id ? colors.accent : "transparent",
                }}
              >
                <Text
                  style={{
                    color: tab === id ? colors.foreground : colors.foregroundMuted,
                    fontSize: base,
                  }}
                >
                  {label}
                </Text>
              </Pressable>
            ))}
          </View>
          {tab === "changes" ? (
            <Changes
              theme={theme}
              git={git}
              workspaceId={workspaceId}
              status={status}
              stashes={stashes}
              onOpenDiff={() => openTab("paseo/diff")}
            />
          ) : tab === "history" ? (
            <History
              {...shared}
              workspaceId={workspaceId}
              onOpenCommit={(sha) => openTab("paseo/commit-diff", { sha })}
            />
          ) : (
            <Stashes {...shared} stashes={stashes} />
          )}
        </>
      );
    body = (
      <>
        <SyncBar
          theme={theme}
          status={status}
          git={git}
          onOpenBranches={() => setChoosingBranch((open) => !open)}
          onOpenSettings={() => {
            close();
            onOpenSettings();
          }}
        />
        {content}
      </>
    );
  }
  return <View style={layout.compact ? { height: Math.round(windowHeight * SHEET_SHARE) } : FRAME}>{body}</View>;
}
