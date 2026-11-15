// SPENDLY-777: new Tamagui-only primitive, no legacy twin. Expense scope only
// (not read by Ganesh/Nutrition, which never mount SpendlyTamaguiProvider).
import { SizableText, XStack } from "tamagui";

import { useTheme } from "@/theme/ThemeProvider";

export type BadgeTone = "primary" | "success" | "destructive" | "warning" | "neutral";

export interface BadgeProps {
  label: string;
  tone?: BadgeTone;
}

export function Badge({ label, tone = "neutral" }: BadgeProps) {
  const { theme } = useTheme();
  const c = theme.colors;
  const { background, foreground } =
    tone === "primary"
      ? { background: c.primaryContainer, foreground: c.onPrimaryContainer }
      : tone === "success"
        ? { background: c.success, foreground: c.successForeground }
        : tone === "destructive"
          ? { background: c.destructive, foreground: c.destructiveForeground }
          : tone === "warning"
            ? { background: c.warning, foreground: c.warningForeground }
            : { background: c.surfaceVariant, foreground: c.onSurfaceVariant };

  return (
    <XStack
      style={{
        backgroundColor: background,
        paddingHorizontal: 8,
        paddingVertical: 2,
        borderRadius: theme.radius.full,
        alignSelf: "flex-start",
      }}
    >
      <SizableText style={{ color: foreground, fontSize: 11, fontFamily: theme.fontFamily.semibold }}>
        {label}
      </SizableText>
    </XStack>
  );
}
