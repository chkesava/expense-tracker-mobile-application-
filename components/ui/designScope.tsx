// SPENDLY-776: which rendering system a subtree's migrated wrappers use.
//
// Defaults to 'legacy' (the existing Gluestack-backed internals), so Ganesh
// Seva and Nutrition Tracker — and any not-yet-migrated Expense screen —
// render exactly as they do today. Only app/(app)/_layout.tsx (the Expense
// shell) sets this to 'tamagui'. Every migrated wrapper (ui/Button,
// ui/Input, ui/Card, common/Modal, common/Dialog, …) reads this scope and
// branches its internals on it; its public props never change.
import { createContext, useContext, type ReactNode } from "react";

export type DesignScope = "legacy" | "tamagui";

const SpendlyDesignScopeContext = createContext<DesignScope>("legacy");

export function useSpendlyDesignScope(): DesignScope {
  return useContext(SpendlyDesignScopeContext);
}

export function SpendlyDesignScope({ scope, children }: { scope: DesignScope; children: ReactNode }) {
  return <SpendlyDesignScopeContext.Provider value={scope}>{children}</SpendlyDesignScopeContext.Provider>;
}
