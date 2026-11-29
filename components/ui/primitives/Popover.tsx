// SPENDLY-778: new Tamagui-only primitive, backed by @tamagui/popover.
import type { ReactNode } from "react";
import { Popover as TamaguiPopover } from "tamagui";

import { useTheme } from "@/theme/ThemeProvider";

export interface PopoverProps {
  trigger: ReactNode;
  children: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  placement?: "top" | "bottom" | "left" | "right";
}

export function Popover({ trigger, children, open, onOpenChange, placement = "bottom" }: PopoverProps) {
  const { theme } = useTheme();
  return (
    <TamaguiPopover placement={placement} open={open} onOpenChange={onOpenChange}>
      <TamaguiPopover.Trigger asChild>{trigger}</TamaguiPopover.Trigger>
      <TamaguiPopover.Content
        style={{
          backgroundColor: theme.colors.card,
          borderRadius: theme.radius.lg,
          borderWidth: 1,
          borderColor: theme.colors.border,
          padding: 12,
        }}
      >
        {children}
      </TamaguiPopover.Content>
    </TamaguiPopover>
  );
}
