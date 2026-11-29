// SPENDLY-778: Tamagui-backed internals for components/common/Modal.tsx,
// rendered only when SpendlyDesignScope === 'tamagui' (the Expense shell).
// Highest-risk single change in the whole epic (77 consumers) — every
// computed value (sheetMaxHeight, asDialog, density, keyboard/safe-area
// adjustments) is still computed once in Modal.tsx exactly as before; this
// file only swaps which primitive renders the result, mirroring the
// Gluestack Modal's layout structure (header/scrollable body/pinned
// footer) element-for-element so behaviour cannot drift between the two
// paths. Uses Tamagui's plain `Dialog` (not `AlertDialog` — a sheet is not
// an alert) for the desktop "asDialog" case (SPENDLY-559) and `Sheet` for
// the bottom-sheet case, exactly as the plan calls for (Sheet + Adapt-style
// centred Dialog at wider layouts) — `asDialog` is Modal.tsx's own existing
// SPENDLY-559 decision, not Tamagui's own `Adapt` breakpoint system, so the
// two paths' switch-over point cannot drift from the legacy path's either.
import { useEffect, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { X } from "lucide-react-native";
import { Dialog as TamaguiDialog, ScrollView as TamaguiScrollView, Sheet } from "tamagui";

import { useTheme } from "@/theme/ThemeProvider";
import { ToastSheetHost } from "@/lib/toast";
import { SPENDLY_DIALOG_MAX_WIDTH } from "@/shared/utils/responsiveLayout";
import { sheetBodyPadding, sheetFooterPadding } from "@/components/common/sheetDensity";

export interface ModalTamaguiProps {
  isOpen: boolean;
  onClose: () => void;
  title?: string;
  children: ReactNode;
  density: "default" | "compact";
  footer?: ReactNode;
  asDialog: boolean;
  sheetMaxHeight: number;
}

export function ModalTamagui({
  isOpen,
  onClose,
  title,
  children,
  density,
  footer,
  asDialog,
  sheetMaxHeight,
}: ModalTamaguiProps) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const compact = density === "compact";

  const handleOpenChange = (open: boolean) => {
    if (!open) onClose();
  };

  const header = title ? (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        paddingHorizontal: compact ? 16 : 20,
        paddingVertical: 12,
        borderBottomWidth: 1,
        borderBottomColor: theme.colors.border,
      }}
    >
      <Text
        numberOfLines={1}
        style={{
          flex: 1,
          fontSize: theme.typography.lg,
          fontFamily: theme.fontFamily.bold,
          color: theme.colors.foreground,
          letterSpacing: -0.2,
        }}
      >
        {title}
      </Text>
      <Pressable onPress={onClose} hitSlop={8} accessibilityRole="button" accessibilityLabel="Close">
        <X size={18} color={theme.colors.mutedForeground} />
      </Pressable>
    </View>
  ) : null;

  // ModalBody is the only scroller, and flexShrink is required: without it
  // the body grows with its children and the container's maxHeight clips
  // the overflow, making a long form's submit button unreachable
  // (SPENDLY-171, same invariant as the legacy Gluestack path).
  const body = (
    <TamaguiScrollView
      style={{ flexGrow: 0, flexShrink: 1 }}
      contentContainerStyle={sheetBodyPadding(density, { withFooter: footer != null }) as any}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="always"
      bounces
    >
      {children}
    </TamaguiScrollView>
  );

  const footerNode =
    footer != null ? (
      <View style={{ borderTopWidth: 1, borderTopColor: theme.colors.border, ...sheetFooterPadding(density) }}>
        {footer}
      </View>
    ) : null;

  if (asDialog) {
    return (
      <TamaguiDialog modal open={isOpen} onOpenChange={handleOpenChange}>
        <TamaguiDialog.Portal>
          <TamaguiDialog.Overlay key="overlay" style={{ backgroundColor: "rgba(0,0,0,0.5)" }} animation="quick" />
          <TamaguiDialog.Content
            key="content"
            style={{
              backgroundColor: theme.colors.card,
              borderRadius: theme.radius.xl,
              width: "90%",
              maxWidth: SPENDLY_DIALOG_MAX_WIDTH,
              maxHeight: sheetMaxHeight,
              overflow: "hidden",
              padding: 0,
            }}
            animation="quick"
          >
            {header}
            {body}
            {footerNode}
          </TamaguiDialog.Content>
        </TamaguiDialog.Portal>
        {isOpen ? <ToastSheetHost /> : null}
      </TamaguiDialog>
    );
  }

  return (
    <Sheet
      modal
      open={isOpen}
      onOpenChange={handleOpenChange}
      snapPoints={[sheetMaxHeight]}
      snapPointsMode="constant"
      dismissOnSnapToBottom
      dismissOnOverlayPress
    >
      <Sheet.Overlay key="overlay" style={{ backgroundColor: "rgba(0,0,0,0.5)" }} animation="quick" />
      <Sheet.Handle style={{ backgroundColor: theme.colors.border }} />
      <Sheet.Container
        style={{
          borderTopLeftRadius: theme.radius.xl,
          borderTopRightRadius: theme.radius.xl,
          overflow: "hidden",
          paddingBottom: Math.max(insets.bottom, 20),
        }}
      >
        <Sheet.Background style={{ backgroundColor: theme.colors.card }} />
        {header}
        {body}
        {footerNode}
      </Sheet.Container>
      {isOpen ? <ToastSheetHost /> : null}
    </Sheet>
  );
}

// Default export: this is what the `modal-tamagui-item` virtual module
// (metro.config.js) resolves to for Expense builds. components/common/
// Modal.tsx imports only from that virtual name, never this path
// directly — Modal.tsx is shared by Ganesh/Nutrition too (the plan's
// highest-risk item, 77 consumers across all three products), so this
// follows the SPENDLY-777/778 bundle-isolation pattern from the start.
export default ModalTamagui;
