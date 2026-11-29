// SPENDLY-778: new Tamagui-only primitive, backed by @tamagui/select.
//
// Fixes the Phase 1 POC's own raw-value display bug (see
// docs/ui-modernization/TAMAGUI_POC_RESULTS.md): `Select.Value`'s default
// child text is the raw `value` string, not a human label, so a selected
// item showed its internal id/code instead of what the user picked. Here
// `Select.Value`'s children are always the matched item's own `label`,
// computed from `items` — never the raw value.
import { ChevronDown } from "lucide-react-native";
import { Select as TamaguiSelect, XStack } from "tamagui";

import { useTheme } from "@/theme/ThemeProvider";

export interface SelectOption {
  label: string;
  value: string;
}

export interface SelectProps {
  items: SelectOption[];
  value: string;
  onValueChange: (value: string) => void;
  placeholder?: string;
}

export function Select({ items, value, onValueChange, placeholder = "Select…" }: SelectProps) {
  const { theme } = useTheme();
  const selectedLabel = items.find((item) => item.value === value)?.label ?? placeholder;

  return (
    <TamaguiSelect value={value} onValueChange={onValueChange}>
      <TamaguiSelect.Trigger
        style={{
          minHeight: 48,
          borderWidth: 1,
          borderColor: theme.colors.border,
          borderRadius: theme.radius.lg,
          paddingHorizontal: 14,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
        }}
      >
        <XStack style={{ flex: 1, alignItems: "center", justifyContent: "space-between" }}>
          <TamaguiSelect.Value
            style={{ color: value ? theme.colors.foreground : theme.colors.mutedForeground, fontFamily: theme.fontFamily.regular }}
          >
            {selectedLabel}
          </TamaguiSelect.Value>
          <ChevronDown size={16} color={theme.colors.mutedForeground} />
        </XStack>
      </TamaguiSelect.Trigger>

      <TamaguiSelect.Content>
        <TamaguiSelect.Viewport
          style={{
            backgroundColor: theme.colors.card,
            borderRadius: theme.radius.lg,
            borderWidth: 1,
            borderColor: theme.colors.border,
          }}
        >
          {items.map((item) => (
            <TamaguiSelect.Item key={item.value} value={item.value} style={{ paddingVertical: 12, paddingHorizontal: 14 }}>
              <TamaguiSelect.ItemText style={{ color: theme.colors.foreground, fontFamily: theme.fontFamily.regular }}>
                {item.label}
              </TamaguiSelect.ItemText>
            </TamaguiSelect.Item>
          ))}
        </TamaguiSelect.Viewport>
      </TamaguiSelect.Content>
    </TamaguiSelect>
  );
}
