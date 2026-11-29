// SPENDLY-777: new Tamagui-only primitive, backed by @tamagui/separator.
import { Separator as TamaguiSeparator } from "tamagui";

import { useTheme } from "@/theme/ThemeProvider";

export interface SeparatorProps {
  vertical?: boolean;
}

export function Separator({ vertical = false }: SeparatorProps) {
  const { theme } = useTheme();
  return <TamaguiSeparator vertical={vertical} style={{ borderColor: theme.colors.border }} />;
}
