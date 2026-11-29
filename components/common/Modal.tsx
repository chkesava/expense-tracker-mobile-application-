import React, { useEffect, useState, type ReactNode } from "react";
import { useWindowDimensions } from "react-native";
import { X } from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  Modal as GluestackModal,
  ModalBackdrop,
  ModalContent,
  ModalHeader,
  ModalCloseButton,
  ModalBody
} from "@/components/ui/modal";
import { Text, View } from "react-native";
import { sheetBodyPadding, sheetFooterPadding } from "./sheetDensity";
import { useKeyboardHeight } from "@/hooks/useKeyboardHeight";
import { useSpendlyScopeVars } from "@/components/layout/SpendlyUIScope";
import { useResponsiveLayout } from "@/hooks/useResponsiveLayout";
import { ToastSheetHost } from "@/lib/toast";
import {
  SPENDLY_DIALOG_MAX_WIDTH,
  sheetPresentationOf,
} from "@/shared/utils/responsiveLayout";
import { useSpendlyDesignScope } from "@/components/ui/designScope";
// SPENDLY-778: imported by its virtual module name, resolved per-product
// by metro.config.js — never `./ModalTamagui` directly. Modal.tsx is the
// highest-traffic shared component in the epic (77 consumers across all
// three products), so a direct import here would statically bundle
// tamagui into Ganesh/Nutrition even though they never render this branch
// — see docs/SPENDLY-777-tamagui-core-toast.md.
import ModalTamagui from "modal-tamagui-item";

export interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  title?: string;
  children: ReactNode;
  /** Cap sheet height. Number = px; string like "88%" = fraction of window. */
  maxHeight?: number | string;
  /**
   * SPENDLY-173: `compact` for dense forms (Add Transaction). By default the
   * sheet stacks Gluestack's ModalContent `p-6` and ModalBody `mt-2 mb-6` on
   * top of its own 20dp body padding, 44dp from the screen edge to the
   * content. Compact clears the Gluestack layers and uses the standard 16dp
   * gutter. The default is unchanged for every other sheet (Ganesh included).
   */
  density?: "default" | "compact";
  /**
   * SPENDLY-548: pinned below the scrolling body, so a form's primary action
   * is always reachable. Pass a `SheetActions` row. Without it the sheet is
   * exactly as before.
   */
  footer?: ReactNode;
}


function resolveMaxHeight(maxHeight: number | string, windowHeight: number): number {
  if (typeof maxHeight === "number" && Number.isFinite(maxHeight)) {
    return maxHeight;
  }
  if (typeof maxHeight === "string") {
    const trimmed = maxHeight.trim();
    if (trimmed.endsWith("%")) {
      const pct = Number.parseFloat(trimmed.slice(0, -1));
      if (Number.isFinite(pct) && pct > 0) {
        return (windowHeight * pct) / 100;
      }
    }
    const asNumber = Number.parseFloat(trimmed);
    if (Number.isFinite(asNumber) && asNumber > 0) {
      return asNumber;
    }
  }
  return windowHeight * 0.88;
}

export function Modal({
  isOpen,
  onClose,
  title,
  children,
  maxHeight = "88%",
  density = "default",
  footer,
}: ModalProps) {
  const compact = density === "compact";
  const insets = useSafeAreaInsets();
  const scopeVars = useSpendlyScopeVars();
  const { height: windowHeight } = useWindowDimensions();
  const keyboardHeight = useKeyboardHeight();
  const { layout } = useResponsiveLayout();
  // SPENDLY-559: on tablet/desktop web a Spendly sheet opens as a centred
  // dialog instead of spanning the browser. Only inside the Spendly shell
  // (scope vars set): Ganesh Seva and Nutrition sheets are unchanged, and
  // phones and native always get the bottom sheet.
  const asDialog = scopeVars !== null && sheetPresentationOf(layout) === "dialog";
  // Never taller than the space between the status bar and the keyboard.
  const sheetMaxHeight = Math.min(
    resolveMaxHeight(maxHeight, windowHeight),
    windowHeight - keyboardHeight - insets.top - 8,
  );
  const designScope = useSpendlyDesignScope();

  if (designScope === "tamagui") {
    return (
      <ModalTamagui
        isOpen={isOpen}
        onClose={onClose}
        title={title}
        density={density}
        footer={footer}
        asDialog={asDialog}
        sheetMaxHeight={sheetMaxHeight}
      >
        {children}
      </ModalTamagui>
    );
  }

  return (
    <GluestackModal
      isOpen={isOpen}
      onClose={onClose}
      size="md"
      className={asDialog ? "justify-center items-center m-0 p-0 w-full" : "justify-end m-0 p-0 w-full"}
      // A real RN Modal window, as on main: it stays above the capsule nav
      // (Android elevation beats portal order) and keeps the caller's context.
      useRNModal
    >
      <ModalBackdrop />
      <ModalContent
        className={
          asDialog
            ? `w-full bg-card rounded-3xl border border-border overflow-hidden m-0 pb-0${compact ? " p-0" : ""}`
            : `w-full bg-card rounded-t-3xl rounded-b-none border-t border-border overflow-hidden m-0 pb-0${compact ? " p-0" : ""}`
        }
        style={[scopeVars, {
          maxHeight: sheetMaxHeight,
          // The keyboard already covers the nav bar inset while it is up.
          paddingBottom: keyboardHeight > 0 ? 12 : Math.max(insets.bottom, 20),
          marginBottom: keyboardHeight,
        }, asDialog ? { maxWidth: SPENDLY_DIALOG_MAX_WIDTH } : null]}
      >
        {title && (
          <ModalHeader
            className={`${compact ? "px-4" : "px-5"} py-3 border-b border-border items-center flex-row justify-between`}
          >
            <Text className="text-lg font-bold text-foreground flex-1 tracking-tight" numberOfLines={1}>
              {title}
            </Text>
            <ModalCloseButton>
              <X size={18} className="text-muted-foreground" />
            </ModalCloseButton>
          </ModalHeader>
        )}
        {/*
          ModalBody is itself a ScrollView (disabled by default in ui/modal).
          It must be the only scroller, and flexShrink is required: without it
          the body grows with its children, ModalContent's maxHeight clips the
          overflow, and the submit buttons on long forms (Add Transaction,
          Borrowing) become unreachable. SPENDLY-171.
        */}
        <ModalBody
          className={compact ? "p-0 m-0" : "p-0"}
          scrollEnabled
          style={{ flexGrow: 0, flexShrink: 1 }}
          contentContainerStyle={sheetBodyPadding(density, { withFooter: footer != null })}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="always"
          bounces
          nestedScrollEnabled
        >
          {children}
        </ModalBody>
        {footer != null ? (
          <View className="border-t border-border" style={sheetFooterPadding(density)}>
            {footer}
          </View>
        ) : null}
      </ModalContent>
      {/* SPENDLY-708: toasts raised while the sheet is open show above it. */}
      {isOpen ? <ToastSheetHost /> : null}
    </GluestackModal>
  );
}

export default Modal;
