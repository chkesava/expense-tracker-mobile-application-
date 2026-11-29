// SPENDLY-778: Tamagui-backed internals for components/common/Dialog.tsx,
// rendered only when SpendlyDesignScope === 'tamagui' (the Expense shell).
// Every behaviour (dismissible, action variants/layout, label mapping) is
// computed once in Dialog.tsx and passed down — this file only swaps which
// primitive renders the result, so the legacy Gluestack path (still used by
// the Ganesh seva consumer, which never sets the Tamagui scope) cannot
// drift from it.
import type { ReactNode } from "react";
import { AlertDialog, Button as TamaguiButtonFrame, ButtonText as TamaguiButtonText, XStack, YStack } from "tamagui";

import { useTheme } from "@/theme/ThemeProvider";
import type { DialogAction } from "@/components/common/Dialog";

export interface DialogTamaguiProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children?: ReactNode;
  actions?: DialogAction[];
  isStacked: boolean;
  dismissible: boolean;
}

export function DialogTamagui({
  isOpen,
  onClose,
  title,
  description,
  children,
  actions,
  isStacked,
  dismissible,
}: DialogTamaguiProps) {
  const { theme } = useTheme();

  return (
    <AlertDialog
      open={isOpen}
      onOpenChange={(open: boolean) => {
        if (!open && dismissible) onClose();
      }}
    >
      <AlertDialog.Portal>
        <AlertDialog.Overlay
          key="overlay"
          style={{ backgroundColor: "rgba(0,0,0,0.5)" }}
          animation="quick"
        />
        <AlertDialog.Content
          key="content"
          style={{
            backgroundColor: theme.colors.card,
            borderRadius: theme.radius.xl,
            padding: 24,
            maxWidth: 400,
            width: "90%",
          }}
          animation="quick"
        >
          <YStack style={{ gap: 8 }}>
            <AlertDialog.Title style={{ fontFamily: theme.fontFamily.bold, fontSize: theme.typography.lg, color: theme.colors.cardForeground }}>
              {title}
            </AlertDialog.Title>
            {description ? (
              <AlertDialog.Description style={{ fontFamily: theme.fontFamily.regular, fontSize: theme.typography.sm, color: theme.colors.mutedForeground, marginBottom: 8 }}>
                {description}
              </AlertDialog.Description>
            ) : null}
            {children}
            {actions?.length ? (
              <XStack style={{ flexDirection: isStacked ? "column" : "row", justifyContent: "flex-end", flexWrap: "wrap", gap: 8, marginTop: 8 }}>
                {actions.map((action) => {
                  const bg =
                    action.variant === "primary"
                      ? theme.colors.primary
                      : action.variant === "destructive"
                        ? theme.colors.destructive
                        : undefined;
                  const fg = action.variant === "primary" || action.variant === "destructive" ? "#FFFFFF" : theme.colors.primary;
                  return (
                    <AlertDialog.Action key={action.label} asChild>
                      <TamaguiButtonFrame
                        disabled={action.disabled || action.loading}
                        onPress={action.onPress}
                        style={[
                          { minHeight: 44, paddingHorizontal: 18, borderRadius: theme.radius.full, backgroundColor: bg, flexBasis: "auto" as const },
                          isStacked ? { width: "100%" } : undefined,
                        ]}
                      >
                        <TamaguiButtonText style={{ fontFamily: theme.fontFamily.semibold, color: fg }}>{action.label}</TamaguiButtonText>
                      </TamaguiButtonFrame>
                    </AlertDialog.Action>
                  );
                })}
              </XStack>
            ) : null}
          </YStack>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog>
  );
}

// Default export: this is what the `dialog-tamagui-item` virtual module
// (metro.config.js) resolves to for Expense builds. components/common/
// Dialog.tsx imports only from that virtual name, never this path
// directly, so Ganesh/Nutrition (which resolve the same virtual name to
// DialogTamaguiStub.tsx instead) never statically reach tamagui through
// the shared Dialog component — see docs/SPENDLY-777-tamagui-core-toast.md
// for why this indirection is required (SPENDLY-777's bundle-leak lesson).
export default DialogTamagui;
