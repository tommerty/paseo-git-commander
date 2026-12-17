import { usePaseo, useSettings, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import {
  SettingsAction,
  SettingsCard,
  SettingsSection,
  SettingsSelect,
  SettingsSwitch,
} from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { Text } from "react-native";
import type { z } from "zod";
import { gitSettings } from "../shared/settings";

const INTERVALS = [1, 3, 5, 10, 15, 30, 60];

type MessageModelValue = z.infer<typeof gitSettings.schema>["messageModel"];

interface MessageModelProps {
  automatic: boolean;
  onAutomaticChange(automatic: boolean): void;
  value: MessageModelValue;
  disabled: boolean;
  onChange(value: MessageModelValue): void;
}

/** Offers whatever providers and models this host has. An empty value means "not chosen". */
function MessageModel({
  automatic,
  onAutomaticChange,
  value,
  disabled,
  onChange,
}: MessageModelProps) {
  const paseo = usePaseo();
  const { data, error } = useQuery({
    queryKey: ["providers"],
    queryFn: () => paseo.providers.waitForReady({ timeoutMs: 20_000 }),
  });
  const ready = (data?.entries ?? []).filter((entry) => entry.enabled && entry.status === "ready");
  const providers = ready.map((entry) => ({
    label: entry.label ?? entry.provider,
    value: entry.provider,
  }));
  // Keep showing a choice this host can no longer offer.
  if (value && !providers.some((option) => option.value === value.provider))
    providers.push({
      label: data ? `${value.provider} (not available)` : value.provider,
      value: value.provider,
    });
  const models = (ready.find((entry) => entry.provider === value?.provider)?.models ?? [])
    .filter((model) => model.isSelectable !== false)
    .map((model) => ({
      // Resold models share a name, so say whose it is.
      label: model.id.includes("/")
        ? `${model.label} (${model.id.slice(0, model.id.indexOf("/"))})`
        : model.label,
      value: model.id,
    }));
  if (value?.model && !models.some((option) => option.value === value.model))
    models.unshift({ label: value.model, value: value.model });
  return (
    <SettingsSection title="Commit messages">
      <SettingsCard>
        <SettingsSwitch
          label="Write when the dropdown opens"
          hint="Sends the changes in the ticked files to the model below. It never replaces a message you typed. When off, press Generate."
          value={automatic}
          disabled={disabled}
          onValueChange={onAutomaticChange}
        />
        <SettingsSelect
          label="Generate with"
          hint="Automatic follows Paseo's metadata generation model. If none is set there, it starts with a small model from the provider this workspace uses."
          error={error?.message}
          value={value?.provider ?? ""}
          disabled={disabled}
          options={[{ label: "Automatic", value: "" }, ...providers]}
          onValueChange={(provider) => onChange(provider ? { provider, model: null } : null)}
        />
        {value ? (
          <SettingsSelect
            label="Model"
            hint="Only this model is used. Small, fast models do this well."
            value={value.model ?? ""}
            disabled={disabled}
            options={[{ label: "Provider's default", value: "" }, ...models]}
            onValueChange={(model) => onChange({ ...value, model: model || null })}
          />
        ) : null}
      </SettingsCard>
    </SettingsSection>
  );
}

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
      <MessageModel
        automatic={values.autoMessage}
        onAutomaticChange={(autoMessage) => save({ autoMessage })}
        value={values.messageModel}
        disabled={saving}
        onChange={(messageModel) => save({ messageModel })}
      />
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
