// SPENDLY-777: new Tamagui-only primitive (linear determinate progress),
// backed by @tamagui/progress. Per the Phase 0 catalog, this is for LINEAR
// bars only — budgets/goals' circular progress stays on the existing SVG
// ProgressRing (components/budgets/BudgetParts.tsx), which Tamagui's
// Progress does not do.
import { Progress as TamaguiProgress } from "tamagui";

import { useTheme } from "@/theme/ThemeProvider";

export interface ProgressProps {
  /** 0-100. */
  value: number;
  tone?: "primary" | "success" | "warning" | "destructive";
}

export function Progress({ value, tone = "primary" }: ProgressProps) {
  const { theme } = useTheme();
  const c = theme.colors;
  const fill =
    tone === "success" ? c.success : tone === "warning" ? c.warning : tone === "destructive" ? c.destructive : c.primary;
  return (
    <TamaguiProgress value={Math.max(0, Math.min(100, value))} style={{ backgroundColor: c.surfaceVariant }}>
      <TamaguiProgress.Indicator style={{ backgroundColor: fill }} animation="quick" />
    </TamaguiProgress>
  );
}
