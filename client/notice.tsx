import type { PluginTheme } from "@getpaseo/plugin";
import { Icon, ScrollView } from "@getpaseo/plugin/client/ui";
import { Text, View } from "react-native";
import { Button, sizes } from "./parts";
import { setState, type Notice } from "./store";
import type { Confirm, Git } from "./use-git";

function describe({ outcome, retry }: Notice): { title: string; detail: string; files: string[] } {
  if (outcome.kind === "conflicts")
    return {
      title: "Can't sync automatically",
      detail: "You and the remote changed the same lines. Nothing has been changed.",
      files: outcome.files,
    };
  if (outcome.kind === "overlap")
    return {
      title: "Commit or stash these first",
      detail: "Incoming commits change files you are editing. Nothing has been changed.",
      files: outcome.files,
    };
  if (outcome.kind === "blocked")
    return {
      title:
        retry && "switchTo" in retry
          ? `Your edits stop the switch to ${retry.switchTo.name}`
          : "Your edits are in the way",
      detail: "Stash them to switch now. You can restore them when you come back.",
      files: [],
    };
  return { title: "That didn't work", detail: outcome.message, files: [] };
}

interface NoticeViewProps {
  theme: PluginTheme;
  notice: Notice;
  git: Git;
  workspaceId: string;
}

/** Takes the place of the tabs until the user decides. */
export function NoticeView({ theme, notice, git, workspaceId }: NoticeViewProps) {
  const { colors } = theme;
  const { sm, base } = sizes(theme);
  const { title, detail, files } = describe(notice);
  const { outcome, retry } = notice;
  return (
    <View style={{ flex: 1, minHeight: 0, padding: 12, gap: 10 }}>
      <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
        <Icon name="TriangleAlert" size={16} color={colors.statusWarning} />
        <Text style={{ flex: 1, color: colors.foreground, fontSize: base, fontWeight: "600" }}>
          {title}
        </Text>
      </View>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ gap: 6 }}>
        <Text selectable style={{ color: colors.foregroundMuted, fontSize: base }}>
          {detail}
        </Text>
        {files.map((file) => (
          <Text key={file} style={{ color: colors.foreground, fontSize: sm }}>
            {file}
          </Text>
        ))}
      </ScrollView>
      <View style={{ flexDirection: "row", gap: 8 }}>
        {outcome.kind === "conflicts" ? (
          <Button
            theme={theme}
            tone="primary"
            grow
            label="Merge and resolve"
            onPress={() => git.remote("mergeAndResolve")}
          />
        ) : null}
        {outcome.kind === "overlap" && retry && "remote" in retry ? (
          <Button
            theme={theme}
            tone="primary"
            grow
            label="Stash and continue"
            onPress={() => git.stashAndRetry(retry.remote)}
          />
        ) : null}
        {outcome.kind === "blocked" && retry && "switchTo" in retry ? (
          <Button
            theme={theme}
            tone="primary"
            grow
            label="Stash and switch"
            onPress={() => git.switchTo(retry.switchTo, { stash: true })}
          />
        ) : null}
        <Button
          theme={theme}
          grow
          label={outcome.kind === "failed" ? "OK" : "Cancel"}
          onPress={() => setState(workspaceId, { notice: null })}
        />
      </View>
    </View>
  );
}

interface ConfirmViewProps {
  theme: PluginTheme;
  confirm: Confirm;
  onDismiss(): void;
}

export function ConfirmView({ theme, confirm, onDismiss }: ConfirmViewProps) {
  const { colors } = theme;
  const { base } = sizes(theme);
  return (
    <View style={{ flex: 1, padding: 12, gap: 10 }}>
      <Text style={{ color: colors.foreground, fontSize: base, fontWeight: "600" }}>
        {confirm.title}
      </Text>
      <Text style={{ flex: 1, color: colors.foregroundMuted, fontSize: base }}>{confirm.detail}</Text>
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Button
          theme={theme}
          tone="danger"
          grow
          label={confirm.label}
          onPress={() => {
            onDismiss();
            confirm.onConfirm();
          }}
        />
        <Button theme={theme} grow label="Cancel" onPress={onDismiss} />
      </View>
    </View>
  );
}
