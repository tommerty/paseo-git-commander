import type { PluginTheme } from "@getpaseo/plugin";
import { FlatList, TextInput } from "@getpaseo/plugin/client/ui";
import { Text, View } from "react-native";
import type { ChangedFile, GitStatus, Stash } from "../shared/contracts";
import { plural } from "./format";
import { Button, Checkbox, Empty, IconButton, Row, sizes } from "./parts";
import { setState, useWorkspaceState } from "./store";
import type { Git } from "./use-git";

const LETTERS: Record<ChangedFile["kind"], string> = {
  added: "A",
  modified: "M",
  deleted: "D",
  renamed: "R",
  untracked: "A",
  conflicted: "!",
};

function kindColor(kind: ChangedFile["kind"], { colors }: PluginTheme) {
  if (kind === "added" || kind === "untracked") return colors.statusSuccess;
  if (kind === "deleted" || kind === "conflicted") return colors.statusDanger;
  return colors.statusWarning;
}

interface FileRowProps {
  theme: PluginTheme;
  file: ChangedFile;
  checked: boolean;
  onCheck(checked: boolean): void;
  onOpen(): void;
  onDiscard?(): void;
}

function FileRow({ theme, file, checked, onCheck, onOpen, onDiscard }: FileRowProps) {
  const { colors } = theme;
  const { sm, base } = sizes(theme);
  const slash = file.path.lastIndexOf("/") + 1;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 12 }}>
      <Checkbox theme={theme} checked={checked} label={`Include ${file.path}`} onChange={onCheck} />
      <Row theme={theme} label={`${file.kind} ${file.path}. Open diff`} onPress={onOpen}>
        <Text style={{ width: 12, color: kindColor(file.kind, theme), fontSize: sm, fontWeight: "600" }}>
          {LETTERS[file.kind]}
        </Text>
        {/* The name always shows; a long folder is cut instead. */}
        <View style={{ flex: 1, flexDirection: "row", gap: 6 }}>
          <Text numberOfLines={1} style={{ color: colors.foreground, fontSize: base, flexShrink: 1 }}>
            {file.path.slice(slash)}
          </Text>
          <Text
            numberOfLines={1}
            style={{ flex: 1, color: colors.foregroundMuted, fontSize: sm, alignSelf: "center" }}
          >
            {file.path.slice(0, Math.max(slash - 1, 0))}
          </Text>
        </View>
        {file.additions ? (
          <Text style={{ color: colors.statusSuccess, fontSize: sm }}>+{file.additions}</Text>
        ) : null}
        {file.deletions ? (
          <Text style={{ color: colors.statusDanger, fontSize: sm }}>−{file.deletions}</Text>
        ) : null}
      </Row>
      {onDiscard ? (
        <IconButton theme={theme} icon="Undo2" label={`Discard ${file.path}`} onPress={onDiscard} />
      ) : null}
    </View>
  );
}

const isNew = (file: ChangedFile) => file.kind === "untracked" || file.kind === "added";

interface ChangesProps {
  theme: PluginTheme;
  workspaceId: string;
  status: GitStatus;
  stashes: readonly Stash[];
  git: Git;
  onOpenDiff(): void;
}

export function Changes({ theme, workspaceId, status, stashes, git, onOpenDiff }: ChangesProps) {
  const { colors } = theme;
  const { sm, base } = sizes(theme);
  const { message, amend: wantsAmend, unticked, generating } = useWorkspaceState(workspaceId);
  const { files, inProgress, branch } = status;
  const ticked = files.filter((file) => !unticked.has(file.path));
  const amend = wantsAmend && status.lastCommitUnpushed && !inProgress;
  const merging = inProgress === "merge";
  const waiting = stashes.find((stash) => stash.ours && stash.branch === branch);
  const working = git.busy !== null || status.operation !== null;
  const ready = merging || (amend ? ticked.length > 0 || message.trim() !== "" : ticked.length > 0 && message.trim() !== "");

  const untick = (paths: string[], checked: boolean) => {
    const next = new Set(unticked);
    for (const path of paths) if (checked) next.delete(path);
    else next.add(path);
    setState(workspaceId, { unticked: next });
  };
  const discard = (chosen: ChangedFile[]) => {
    const deleted = chosen.filter(isNew).length;
    git.discard(
      chosen.map((file) => file.path),
      deleted > 0
        ? `This deletes ${plural(deleted, "new file")}. It can't be undone.`
        : "This can't be undone.",
    );
  };

  let commitLabel = `Commit ${plural(ticked.length, "file")}`;
  if (merging) commitLabel = "Commit merge";
  else if (amend) commitLabel = "Amend last commit";

  return (
    <View style={{ flex: 1, minHeight: 0 }}>
      {waiting && !inProgress ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, paddingTop: 8 }}>
          <Text style={{ flex: 1, color: colors.foregroundMuted, fontSize: sm }}>
            You stashed edits on this branch.
          </Text>
          <Button
            theme={theme}
            label="Restore"
            disabled={working}
            onPress={() => git.stash("restore", waiting.sha)}
          />
        </View>
      ) : null}

      {files.length === 0 ? (
        <Empty theme={theme}>No uncommitted changes.</Empty>
      ) : (
        <>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 12, paddingVertical: 6 }}>
            <View style={{ flex: 1 }}>
              <Checkbox
                theme={theme}
                showLabel
                checked={ticked.length === files.length}
                label={`${ticked.length} of ${plural(files.length, "file")}`}
                onChange={(checked) => untick(files.map((file) => file.path), checked)}
              />
            </View>
            {inProgress ? null : (
              <>
                <IconButton
                  theme={theme}
                  icon="Archive"
                  label="Stash all changes"
                  disabled={working}
                  onPress={() => git.stash("save")}
                />
                <IconButton
                  theme={theme}
                  icon="Trash2"
                  label="Discard ticked files"
                  disabled={working || ticked.length === 0}
                  onPress={() => discard(ticked)}
                />
              </>
            )}
          </View>
          <FlatList
            style={{ flex: 1, minHeight: 0 }}
            data={files}
            keyExtractor={(file) => file.path}
            renderItem={({ item }) => (
              <FileRow
                theme={theme}
                file={item}
                checked={!unticked.has(item.path)}
                onCheck={(checked) => untick([item.path], checked)}
                onOpen={onOpenDiff}
                onDiscard={inProgress || working ? undefined : () => discard([item])}
              />
            )}
          />
          {status.fileCount > files.length ? (
            <Text style={{ color: colors.foregroundMuted, fontSize: sm, paddingHorizontal: 12, paddingTop: 4 }}>
              {plural(status.fileCount - files.length, "more file")} not shown or committed.
            </Text>
          ) : null}
        </>
      )}

      {files.length > 0 || status.lastCommitUnpushed ? (
        <View style={{ gap: 8, padding: 12, borderTopWidth: 1, borderTopColor: colors.border }}>
          <TextInput
            accessibilityLabel="Commit message"
            placeholder={generating ? "Writing a message… or type your own" : merging || amend ? "Message (empty keeps the current one)" : "Commit message"}
            placeholderTextColor={colors.foregroundMuted}
            multiline
            value={message}
            onChangeText={(text) => setState(workspaceId, { message: text })}
            style={{
              height: message.includes("\n") ? 96 : 48,
              paddingHorizontal: 8,
              paddingVertical: 6,
              borderWidth: 1,
              borderRadius: 6,
              borderColor: colors.border,
              backgroundColor: colors.surface0,
              color: colors.foreground,
              fontSize: base,
              textAlignVertical: "top",
            }}
          />
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <View style={{ flex: 1 }}>
              {status.lastCommitUnpushed && !inProgress ? (
                <Checkbox
                  theme={theme}
                  showLabel
                  checked={amend}
                  label="Amend"
                  onChange={git.setAmend}
                />
              ) : null}
            </View>
            {merging ? null : (
              <Button
                theme={theme}
                icon="Sparkles"
                label="Generate"
                accessibilityLabel="Generate a commit message from the ticked files"
                busy={generating}
                disabled={working || (ticked.length === 0 && !amend)}
                onPress={() => git.generate(ticked, amend)}
              />
            )}
            <Button
              theme={theme}
              tone="primary"
              label={commitLabel}
              busy={git.busy === "commit"}
              disabled={!ready || working}
              onPress={() => void git.commit(ticked.map((file) => file.path))}
            />
          </View>
        </View>
      ) : null}
    </View>
  );
}
