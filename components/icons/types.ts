// SPENDLY-776: shared icon-component contract.
//
// Both Lucide (lucide-react-native) and Iconoir (iconoir-react-native)
// icons already satisfy this shape, so existing props typed `LucideIcon`
// across the codebase (SwipeableRow, lib/toast, KpiCard, QuickAddWidget,
// the tab bars, …) can switch to `AppIconComponent` with no behaviour
// change — it is a strict supertype of what they already accept.
import type { ComponentType } from "react";
import type { StyleProp, ViewStyle } from "react-native";

import type { IconName } from "./registry";

export type AppIconComponent = ComponentType<{
  size?: number;
  color?: string;
  strokeWidth?: number;
  style?: StyleProp<ViewStyle>;
}>;

/** Semantic icon name. Matches the Lucide name the codebase already uses
 * today (e.g. "AlertTriangle", "ChevronRight"), so a G1-G8 migration story
 * can do a mechanical `<AlertTriangle ... />` -> `<AppIcon name="AlertTriangle" ... />`
 * swap without learning new names. Re-exported from the generated registry,
 * which is the single source of truth for the name list — see registry.ts
 * and docs/ui-modernization/ICONOIR_MIGRATION_MATRIX.md for where each one maps. */
export type { IconName };

export type IconSize = "xs" | "sm" | "md" | "lg" | "xl";
export type IconVariant = "outline" | "solid";

export interface AppIconProps {
  name: IconName;
  size?: IconSize | number;
  /** Explicit colour. If omitted, AppIcon does not supply one — the caller's
   * surrounding theme color must be passed, matching how every existing
   * Lucide call site in this codebase already passes `color` explicitly
   * (Iconoir's "currentColor" default does not work on native — see
   * docs/ui-modernization/TAMAGUI_FULL_COMPONENT_CATALOG.md §4 "Core/infra"
   * and the Phase 1 POC's ASSUMED note on this). */
  color: string;
  strokeWidth?: number;
  variant?: IconVariant;
  style?: StyleProp<ViewStyle>;
}
