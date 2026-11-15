// SPENDLY-777: Tamagui-styled toast item visual.
//
// Deliberately NOT a swap to @tamagui/toast's own toast()/<Toast> singleton
// engine. That engine owns its full lifecycle globally and has no concept
// of "render inside this specific open Modal's window" — exactly the
// SPENDLY-708 sheet-routing behaviour the existing host/state system
// (lib/toast.tsx's ToastProvider/ToastHostContext/ToastSheetHost) already
// solves. Swapping the whole engine would risk that behaviour with no way
// to verify the interaction without a device. Per the plan's own fallback:
// keep the existing host/state/routing architecture completely unchanged,
// and restyle only the rendered item using Tamagui primitives/tokens.
//
// See docs/ui-modernization/TAMAGUI_FULL_COMPONENT_CATALOG.md §4 and
// docs/SPENDLY-777-tamagui-core-toast.md for the full reasoning.
import { useEffect } from "react";
import { Pressable } from "react-native";
import Animated, { FadeInDown, FadeOutDown } from "react-native-reanimated";
import { SizableText, XStack, YStack } from "tamagui";

import { useMotionReduced } from "@/theme/motion";
import { useTheme } from "@/theme/ThemeProvider";
import { haptic } from "@/lib/haptics";

import type { IconName } from "@/components/icons";
import { AppIcon } from "@/components/icons";

export type ToastItemTone = "success" | "error" | "info" | "warning" | "message" | "loading";

export interface ToastItemTamaguiProps {
  tone: ToastItemTone;
  title?: string;
  message: string;
  description?: string;
  action?: { label: string; onPress: () => void };
  onDismiss: () => void;
}

const TONE_ICON: Partial<Record<ToastItemTone, IconName>> = {
  success: "CheckCircle2",
  error: "XCircle",
  warning: "AlertTriangle",
  info: "Info",
};

export function ToastItemTamagui({ tone, title, message, description, action, onDismiss }: ToastItemTamaguiProps) {
  const { theme } = useTheme();
  const reducedMotion = useMotionReduced();
  const c = theme.colors;

  const toneColor =
    tone === "success"
      ? c.success
      : tone === "error"
        ? c.destructive
        : tone === "warning"
          ? c.warning
          : tone === "info"
            ? c.primary
            : c.foreground;

  useEffect(() => {
    if (tone === "success") void haptic.success();
    else if (tone === "error") void haptic.error();
  }, [tone]);

  const iconName = TONE_ICON[tone];

  return (
    <Animated.View entering={reducedMotion ? undefined : FadeInDown} exiting={reducedMotion ? undefined : FadeOutDown}>
      <Pressable onPress={onDismiss} accessibilityRole="alert" accessibilityLiveRegion="polite">
        <XStack
          style={{
            backgroundColor: theme.colors.card,
            borderRadius: theme.radius.lg,
            borderWidth: 1,
            borderColor: theme.colors.border,
            paddingHorizontal: 16,
            paddingVertical: 12,
            alignItems: "center",
            gap: 10,
            ...theme.elevation[2],
          }}
        >
          {tone === "loading" ? (
            <AppIcon name="RefreshCw" size="sm" color={toneColor} />
          ) : iconName ? (
            <AppIcon name={iconName} size="sm" color={toneColor} />
          ) : null}
          <YStack style={{ flex: 1, gap: 2 }}>
            {title ? (
              <SizableText style={{ fontFamily: theme.fontFamily.semibold, color: theme.colors.cardForeground }}>
                {title}
              </SizableText>
            ) : null}
            <SizableText
              style={{
                fontFamily: title ? theme.fontFamily.regular : theme.fontFamily.semibold,
                color: title ? theme.colors.mutedForeground : theme.colors.cardForeground,
              }}
            >
              {message}
            </SizableText>
            {description ? (
              <SizableText style={{ fontFamily: theme.fontFamily.regular, color: theme.colors.mutedForeground, fontSize: 12 }}>
                {description}
              </SizableText>
            ) : null}
          </YStack>
          {action ? (
            <Pressable onPress={action.onPress} hitSlop={8}>
              <SizableText style={{ fontFamily: theme.fontFamily.semibold, color: theme.colors.primary }}>
                {action.label}
              </SizableText>
            </Pressable>
          ) : null}
        </XStack>
      </Pressable>
    </Animated.View>
  );
}

// Default export: this is what the `toast-tamagui-item` virtual module
// (metro.config.js) resolves to for Expense builds. lib/toast.tsx imports
// only from that virtual name, never this path directly, so Ganesh/
// Nutrition (which resolve the same virtual name to ToastItemStub.tsx
// instead) never statically reach tamagui or the Iconoir-backed icon
// registry through the shared toast system.
export default ToastItemTamagui;
