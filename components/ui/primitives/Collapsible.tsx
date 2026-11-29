// SPENDLY-778: new Tamagui-only primitive, backed by @tamagui/collapsible.
// For a single expand/collapse region where Accordion's multi-section
// semantics are overkill (e.g. "show more" on a long description) — see
// docs/ui-modernization/TAMAGUI_FULL_COMPONENT_CATALOG.md.
import type { ReactNode } from "react";
import { Text } from "react-native";
import { ChevronDown } from "lucide-react-native";
import { Collapsible as TamaguiCollapsible, XStack } from "tamagui";

import { useTheme } from "@/theme/ThemeProvider";

export interface CollapsibleProps {
  label: string;
  children: ReactNode;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
}

export function Collapsible({ label, children, open, defaultOpen, onOpenChange }: CollapsibleProps) {
  const { theme } = useTheme();
  return (
    <TamaguiCollapsible open={open} defaultOpen={defaultOpen} onOpenChange={onOpenChange}>
      <TamaguiCollapsible.Trigger>
        {({ open: isOpen }: { open: boolean }) => (
          <XStack style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingVertical: 8 }}>
            <Text style={{ fontFamily: theme.fontFamily.semibold, color: theme.colors.primary, fontSize: 14 }}>{label}</Text>
            <ChevronDown
              size={16}
              color={theme.colors.primary}
              style={{ transform: [{ rotate: isOpen ? "180deg" : "0deg" }] }}
            />
          </XStack>
        )}
      </TamaguiCollapsible.Trigger>
      <TamaguiCollapsible.Content animation="quick">{children}</TamaguiCollapsible.Content>
    </TamaguiCollapsible>
  );
}
