// SPENDLY-778: new Tamagui-only primitive, backed by @tamagui/group.
// Merges adjacent children's corners/borders into one visually-grouped
// unit (segmented-control-style). Available for a future button-group
// screen — see ToggleGroup.tsx's comment for why this doesn't replace
// ui/SegmentedControl/RangeSegmentedControl.
import type { ReactNode } from "react";
import { XGroup as TamaguiXGroup, YGroup as TamaguiYGroup } from "tamagui";

export interface GroupProps {
  children: ReactNode;
  /** Row (default) or column layout. */
  orientation?: "horizontal" | "vertical";
}

export function Group({ children, orientation = "horizontal" }: GroupProps) {
  if (orientation === "vertical") {
    return <TamaguiYGroup style={{ borderRadius: 12, overflow: "hidden" }}>{children}</TamaguiYGroup>;
  }
  return <TamaguiXGroup style={{ borderRadius: 12, overflow: "hidden" }}>{children}</TamaguiXGroup>;
}
