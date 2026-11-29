// SPENDLY-777: new Tamagui-only primitive, backed by @tamagui/spinner (wraps RN ActivityIndicator).
import { Spinner as TamaguiSpinner } from "tamagui";

import { useTheme } from "@/theme/ThemeProvider";

export interface SpinnerProps {
  size?: "small" | "large";
  color?: string;
}

export function Spinner({ size = "small", color }: SpinnerProps) {
  const { theme } = useTheme();
  return <TamaguiSpinner size={size} color={color ?? theme.colors.primary} />;
}
