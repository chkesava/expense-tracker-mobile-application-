// SPENDLY-778: new Tamagui-only primitive, backed by @tamagui/tooltip.
import type { ReactNode } from "react";
import { Text } from "react-native";
import { Tooltip as TamaguiTooltip } from "tamagui";

import { useTheme } from "@/theme/ThemeProvider";

export interface TooltipProps {
  trigger: ReactNode;
  label: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

export function Tooltip({ trigger, label, open, onOpenChange }: TooltipProps) {
  const { theme } = useTheme();
  return (
    <TamaguiTooltip open={open} onOpenChange={onOpenChange}>
      <TamaguiTooltip.Trigger asChild>{trigger}</TamaguiTooltip.Trigger>
      <TamaguiTooltip.Content
        style={{
          backgroundColor: theme.colors.foreground,
          borderRadius: theme.radius.md,
          paddingHorizontal: 10,
          paddingVertical: 6,
        }}
      >
        <TamaguiTooltip.Arrow style={{ backgroundColor: theme.colors.foreground }} />
        <Text style={{ color: theme.colors.background, fontSize: 12, fontFamily: theme.fontFamily.medium }}>{label}</Text>
      </TamaguiTooltip.Content>
    </TamaguiTooltip>
  );
}
