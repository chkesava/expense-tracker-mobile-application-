// SPENDLY-778: new Tamagui-only primitive, backed by @tamagui/toggle-group.
// Available for a future segmented-control-style screen — NOT a forced
// replacement for ui/SegmentedControl/RangeSegmentedControl. Those are
// already plain Pressable+StyleSheet with fully Spendly-specific colour/
// behaviour logic and no Gluestack dependency (confirmed when Stage C
// deferred them for the same reason), so there's nothing to "migrate"
// there — converting them to this would be a materially bigger rewrite
// (shared-state group semantics vs. today's independent pressables, used
// across 89+13 files) for no engine-swap benefit. Per CLAUDE.md: no
// parallel system without a demonstrated need.
import type { ReactNode } from "react";
import { Text } from "react-native";
import { ToggleGroup as TamaguiToggleGroup } from "tamagui";

import { useTheme } from "@/theme/ThemeProvider";

export interface ToggleGroupItem {
  value: string;
  label: ReactNode;
}

export interface ToggleGroupProps {
  items: ToggleGroupItem[];
  value: string;
  onValueChange: (value: string) => void;
  disabled?: boolean;
}

export function ToggleGroup({ items, value, onValueChange, disabled }: ToggleGroupProps) {
  const { theme } = useTheme();
  return (
    <TamaguiToggleGroup
      type="single"
      value={value}
      onValueChange={(next: string) => {
        if (next) onValueChange(next);
      }}
      disabled={disabled}
      style={{
        borderWidth: 1,
        borderColor: theme.colors.border,
        borderRadius: theme.radius.full,
        overflow: "hidden",
      }}
    >
      {items.map((item) => (
        <TamaguiToggleGroup.Item
          key={item.value}
          value={item.value}
          style={{
            flex: 1,
            paddingVertical: 10,
            backgroundColor: value === item.value ? theme.colors.primary : "transparent",
          }}
        >
          <Text
            style={{
              color: value === item.value ? "#FFFFFF" : theme.colors.foreground,
              fontFamily: theme.fontFamily.semibold,
              fontSize: 13,
            }}
          >
            {item.label}
          </Text>
        </TamaguiToggleGroup.Item>
      ))}
    </TamaguiToggleGroup>
  );
}
