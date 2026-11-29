// SPENDLY-777: new Tamagui-only primitive, backed by @tamagui/tabs (roving
// focus built in). Not a replacement for any existing component yet — made
// available for future screens (e.g. AccountSectionTabs/LedgerSectionTabs
// are candidates per docs/ui-modernization/TAMAGUI_COMPONENT_MIGRATION_PLAN.md,
// but migrating those specific call sites is deferred to a later stage/story).
import type { ReactNode } from "react";
import { SizableText, Tabs as TamaguiTabs } from "tamagui";

import { useTheme } from "@/theme/ThemeProvider";

export interface TabsItem {
  value: string;
  label: string;
}

export interface TabsProps {
  items: TabsItem[];
  value: string;
  onChange: (value: string) => void;
  children?: ReactNode;
}

export function Tabs({ items, value, onChange, children }: TabsProps) {
  const { theme } = useTheme();
  return (
    <TamaguiTabs value={value} onValueChange={onChange} orientation="horizontal" flexDirection="column">
      <TamaguiTabs.List style={{ backgroundColor: theme.colors.surfaceVariant, borderRadius: theme.radius.full }}>
        {items.map((item) => (
          <TamaguiTabs.Tab key={item.value} value={item.value} flex={1}>
            <SizableText
              style={{
                fontFamily: theme.fontFamily.medium,
                color: value === item.value ? theme.colors.primary : theme.colors.mutedForeground,
              }}
            >
              {item.label}
            </SizableText>
          </TamaguiTabs.Tab>
        ))}
      </TamaguiTabs.List>
      {children}
    </TamaguiTabs>
  );
}
