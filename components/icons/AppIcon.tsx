// SPENDLY-776: the one icon component Expense screens render.
//
// Resolves `name` through LUCIDE_REGISTRY or ICONOIR_REGISTRY depending on
// the active IconSet (defaults to 'lucide' everywhere except inside the
// Expense shell — see iconSet.tsx). A shared component (components/common/*)
// rendered inside Ganesh or Nutrition therefore keeps showing Lucide icons
// with zero behaviour change; the same file rendered inside Expense shows
// Iconoir.
import { useMemo } from "react";

import { useIconSet } from "./iconSet";
import { ICONOIR_REGISTRY, LUCIDE_REGISTRY, type IconName } from "./registry";
import { defaultStrokeWidthFor, ICON_SIZE } from "./tokens";
import type { AppIconProps, IconSize as IconSizeToken } from "./types";

function resolveSizePx(size: IconSizeToken | number | undefined): number {
  if (typeof size === "number") return size;
  return ICON_SIZE[size ?? "md"];
}

export function AppIcon({ name, size, color, strokeWidth, style }: AppIconProps) {
  const set = useIconSet();
  const sizePx = resolveSizePx(size);
  const resolvedStroke = strokeWidth ?? defaultStrokeWidthFor(sizePx);

  const Icon = useMemo(() => {
    const registry = set === "iconoir" ? ICONOIR_REGISTRY : LUCIDE_REGISTRY;
    const resolved = registry[name as IconName];
    if (resolved) return resolved;
    // Dev-time fallback: an Expense-only icon name requested while the
    // Iconoir branch is missing it (should not happen — the generator
    // refuses to build a registry with Expense/shared gaps) falls back to
    // the Lucide entry rather than crashing the screen.
    if (__DEV__) {
      console.warn(`[AppIcon] "${name}" has no ${set} entry; falling back to lucide`);
    }
    return LUCIDE_REGISTRY[name as IconName];
  }, [name, set]);

  if (!Icon) return null;

  return <Icon size={sizePx} color={color} strokeWidth={resolvedStroke} style={style} />;
}

export default AppIcon;
