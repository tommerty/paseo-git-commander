import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import type { ReactNode } from "react";
import { ActivityIndicator, Pressable, Text, View, type PressableStateCallbackType } from "react-native";

export const sizes = (theme: PluginTheme) => ({
  sm: theme.fontSize?.sm ?? 12,
  base: theme.fontSize?.base ?? 14,
});

export const isHovered = (state: PressableStateCallbackType) =>
  state.pressed || (state as { hovered?: boolean }).hovered === true;

interface ButtonProps {
  theme: PluginTheme;
  label: string;
  icon?: string;
  onPress(): void;
  tone?: "primary" | "plain" | "danger";
  disabled?: boolean;
  busy?: boolean;
  /** Share the row equally with the other buttons in it. */
  grow?: boolean;
  accessibilityLabel?: string;
}

export function Button({
  theme,
  label,
  icon,
  onPress,
  tone = "plain",
  disabled = false,
  busy = false,
  grow = false,
  accessibilityLabel,
}: ButtonProps) {
  const { colors } = theme;
  const color =
    tone === "primary"
      ? colors.accentForeground
      : tone === "danger"
        ? colors.statusDanger
        : colors.foreground;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: disabled || busy, busy }}
      disabled={disabled || busy}
      onPress={onPress}
      style={(state) => ({
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 6,
        minHeight: 32,
        paddingHorizontal: 10,
        paddingVertical: 6,
        borderRadius: 6,
        backgroundColor: tone === "primary" ? colors.accent : colors.surface2,
        opacity: disabled ? 0.45 : isHovered(state) ? 0.8 : 1,
        ...(grow ? { flex: 1 } : null),
      })}
    >
      {busy ? (
        <ActivityIndicator size="small" color={color} />
      ) : icon ? (
        <Icon name={icon} size={14} color={color} />
      ) : null}
      <Text numberOfLines={1} style={{ color, fontSize: sizes(theme).base, fontWeight: "500", flexShrink: 1 }}>
        {label}
      </Text>
    </Pressable>
  );
}

interface IconButtonProps {
  theme: PluginTheme;
  icon: string;
  label: string;
  onPress(): void;
  disabled?: boolean;
}

export function IconButton({ theme, icon, label, onPress, disabled = false }: IconButtonProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      hitSlop={8}
      onPress={onPress}
      style={(state) => ({
        padding: 4,
        borderRadius: 4,
        opacity: disabled ? 0.4 : 1,
        backgroundColor: isHovered(state) ? theme.colors.surface2 : "transparent",
      })}
    >
      <Icon name={icon} size={14} color={theme.colors.foregroundMuted} />
    </Pressable>
  );
}

interface RowProps {
  theme: PluginTheme;
  children: ReactNode;
  onPress?(): void;
  label: string;
  disabled?: boolean;
}

export function Row({ theme, children, onPress, label, disabled = false }: RowProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled || !onPress}
      onPress={onPress}
      style={(state) => ({
        flex: 1,
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        minHeight: 32,
        paddingHorizontal: 6,
        paddingVertical: 4,
        borderRadius: 6,
        opacity: disabled ? 0.5 : 1,
        backgroundColor: onPress && isHovered(state) ? theme.colors.surface2 : "transparent",
      })}
    >
      {children}
    </Pressable>
  );
}

interface CheckboxProps {
  theme: PluginTheme;
  checked: boolean;
  label: string;
  /** Draws the label beside the box instead of only announcing it. */
  showLabel?: boolean;
  onChange(checked: boolean): void;
  disabled?: boolean;
}

export function Checkbox({ theme, checked, label, showLabel, onChange, disabled }: CheckboxProps) {
  const { colors } = theme;
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={label}
      accessibilityState={{ checked, disabled }}
      disabled={disabled}
      hitSlop={8}
      onPress={() => onChange(!checked)}
      style={{ flexDirection: "row", alignItems: "center", gap: 6, opacity: disabled ? 0.45 : 1 }}
    >
      <View
        style={{
          width: 16,
          height: 16,
          borderRadius: 4,
          borderWidth: 1,
          alignItems: "center",
          justifyContent: "center",
          borderColor: checked ? colors.accent : colors.foregroundMuted,
          backgroundColor: checked ? colors.accent : "transparent",
        }}
      >
        {checked ? <Icon name="Check" size={12} color={colors.accentForeground} /> : null}
      </View>
      {showLabel ? (
        <Text style={{ color: colors.foreground, fontSize: sizes(theme).sm }}>{label}</Text>
      ) : null}
    </Pressable>
  );
}

export function Empty({ theme, children }: { theme: PluginTheme; children: string }) {
  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 16 }}>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: sizes(theme).base, textAlign: "center" }}>
        {children}
      </Text>
    </View>
  );
}
