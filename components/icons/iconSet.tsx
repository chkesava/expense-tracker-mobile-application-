// SPENDLY-776: which icon library a subtree renders through.
//
// Defaults to 'lucide' so Ganesh Seva and Nutrition Tracker — and any
// Expense code that hasn't been migrated yet — render exactly as they do
// today with zero change. Only app/(app)/_layout.tsx (the Expense shell)
// sets this to 'iconoir'. Shared components (components/common/*,
// ui/AddFab, lib/toast — the "S" rows in
// docs/ui-modernization/ICONOIR_MIGRATION_MATRIX.md) read this context so
// the SAME component file renders Lucide inside Ganesh/Nutrition and
// Iconoir inside Expense, without a per-product fork.
import { createContext, useContext, type ReactNode } from "react";

export type IconSet = "lucide" | "iconoir";

const IconSetContext = createContext<IconSet>("lucide");

export function useIconSet(): IconSet {
  return useContext(IconSetContext);
}

export function IconSetScope({ set, children }: { set: IconSet; children: ReactNode }) {
  return <IconSetContext.Provider value={set}>{children}</IconSetContext.Provider>;
}
