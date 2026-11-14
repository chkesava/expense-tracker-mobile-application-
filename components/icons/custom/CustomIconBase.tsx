// SPENDLY-776: shared wrapper for the 16 Expense/shared custom icons
// (see docs/ui-modernization/ICONOIR_MIGRATION_MATRIX.md for which Lucide
// icons these replace and why no Iconoir equivalent exists).
//
// Drawn on Iconoir's own conventions: 24x24 viewBox, round linecap/linejoin,
// fill="none" (outline style, matching Iconoir's "regular" variant), no
// hard-coded colour. These are a first engineering pass at matching
// Iconoir's house style, not a designer's output — flagged in
// docs/ui-modernization/TAMAGUI_DESIGN_SYSTEM.md §9 for visual review
// before they ship to users.
import type { ReactNode } from "react";
import Svg from "react-native-svg";

export interface CustomIconProps {
  size?: number;
  color?: string;
  strokeWidth?: number;
}

export function CustomIconFrame({
  size = 24,
  strokeWidth = 1.75,
  children,
}: CustomIconProps & { children: (strokeWidth: number) => ReactNode }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      {children(strokeWidth)}
    </Svg>
  );
}
