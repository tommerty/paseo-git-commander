import { useSettings, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import {
  SettingsAction,
  SettingsCard,
  SettingsSection,
  SettingsSelect,
  SettingsSwitch,
} from "@getpaseo/plugin/client/ui";
import { Text } from "react-native";
import { gitSettings } from "../shared/settings";

const INTERVALS = [1, 3, 5, 10, 15, 30, 60];

export function GitSettings({ theme }: PluginSurfaceProps) {
  const settings = useSettings(gitSettings);
  if (settings.status === "loading")
    return <Text style={{ color: theme.colors.foregroundMuted }}>Loading…</Text>;
  if (settings.status !== "ready")
    return (
      <SettingsSection title="Git Commander">
        <SettingsCard>
          <SettingsAction
            label="Settings could not be read"
            error={settings.error}
            actionLabel="Reset"
            onPress={() => void settings.reset()}
          />
        </SettingsCard>
      </SettingsSection>
    );
  const { values, revision, saving, saveError } = settings;
  const save = (patch: Partial<typeof values>) =>
    void settings.save({ ...values, ...patch }, revision);
  const intervals = [...new Set([...INTERVALS, values.intervalMinutes])].sort((a, b) => a - b);
  return (
    <>
      <SettingsSection title="Auto-fetch">
        <SettingsCard>
          <SettingsSwitch
            label="Fetch automatically"
            hint="Checks every remote of each open Git workspace. It never changes your files."
            error={saveError}
            value={values.autoFetch}
            disabled={saving}
            onValueChange={(autoFetch) => save({ autoFetch })}
          />
          <SettingsSelect
            label="How often"
            value={String(values.intervalMinutes)}
            disabled={saving || !values.autoFetch}
            options={intervals.map((minutes) => ({
              label: minutes === 1 ? "Every minute" : `Every ${minutes} minutes`,
              value: String(minutes),
            }))}
            onValueChange={(minutes) => save({ intervalMinutes: Number(minutes) })}
          />
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title="Pull and Sync">
        <SettingsCard>
          <SettingsSelect
            label="When both sides have commits"
            hint="Merge leaves your commits as they are. Rebase replays them on top, and signs each one again."
            value={values.integrate}
            disabled={saving}
            options={[
              { label: "Merge", value: "merge" },
              { label: "Rebase", value: "rebase" },
            ]}
            onValueChange={(integrate) => save({ integrate })}
          />
        </SettingsCard>
      </SettingsSection>
    </>
  );
}
