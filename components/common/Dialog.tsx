import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { Button } from "@/components/ui/Button"; // Keep using our bridged Button
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogBody,
  AlertDialogFooter
} from "@/components/ui/alert-dialog";
import { Text } from "react-native";
import { useSpendlyScopeVars } from "@/components/layout/SpendlyUIScope";
import { useSpendlyDesignScope } from "@/components/ui/designScope";
// SPENDLY-778: imported by its virtual module name, resolved per-product
// by metro.config.js — never `./DialogTamagui` directly. Dialog.tsx is
// shared with one Ganesh consumer (app/(ganesh)/seva/[id].tsx), so a
// direct import here would statically bundle tamagui into Ganesh even
// though it never renders this branch (its design scope is never
// 'tamagui') — see docs/SPENDLY-777-tamagui-core-toast.md.
import DialogTamagui from "dialog-tamagui-item";

export type DialogAction = {
  label: string;
  onPress: () => void;
  variant?: "primary" | "destructive" | "ghost";
  loading?: boolean;
  disabled?: boolean;
};

export type DialogProps = {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children?: ReactNode;
  /** Row for short confirms; stacked for 3+ actions or explicit long labels. */
  actionsLayout?: "row" | "stacked";
  actions?: DialogAction[];
  /** When false, scrim tap does not dismiss (back still calls onClose). */
  dismissible?: boolean;
};

/** MD3 alert dialog mapped to Gluestack AlertDialog. */
export function Dialog({
  isOpen,
  onClose,
  title,
  description,
  children,
  actions,
  actionsLayout,
  dismissible = true,
}: DialogProps) {
  const layout =
    actionsLayout ??
    (actions && actions.length > 2 ? "stacked" : "row");

  // Keep existing action styles
  const isStacked = layout === "stacked";
  const scopeVars = useSpendlyScopeVars();
  const designScope = useSpendlyDesignScope();

  if (designScope === "tamagui") {
    return (
      <DialogTamagui
        isOpen={isOpen}
        onClose={onClose}
        title={title}
        description={description}
        actions={actions}
        isStacked={isStacked}
        dismissible={dismissible}
      >
        {children}
      </DialogTamagui>
    );
  }

  return (
    <AlertDialog
      isOpen={isOpen}
      onClose={dismissible ? onClose : () => {}}
      // A real RN Modal window, as on main: it stays above the capsule nav
      // (Android elevation beats portal order) and keeps the caller's context.
      useRNModal
    >
      <AlertDialogBackdrop />
      <AlertDialogContent className="p-6 bg-card border-none max-w-[400px]" style={scopeVars ?? undefined}>
        <AlertDialogHeader className="mb-2 p-0 border-none">
          <Text className="text-xl font-bold text-foreground">{title}</Text>
        </AlertDialogHeader>
        
        <AlertDialogBody className="mb-4 p-0">
          {description && (
            <Text className="text-sm text-muted-foreground mb-4">{description}</Text>
          )}
          {children}
        </AlertDialogBody>
        
        {actions?.length ? (
          <AlertDialogFooter className="p-0 border-none">
            <View className={`w-full flex ${isStacked ? 'flex-col gap-2' : 'flex-row justify-end gap-2 flex-wrap'}`}>
              {actions.map((action) => (
                <Button
                  key={action.label}
                  variant={action.variant ?? "ghost"}
                  loading={action.loading}
                  disabled={action.disabled}
                  onPress={action.onPress}
                  style={isStacked ? { width: '100%' } : undefined}
                >
                  {action.label}
                </Button>
              ))}
            </View>
          </AlertDialogFooter>
        ) : null}
      </AlertDialogContent>
    </AlertDialog>
  );
}
