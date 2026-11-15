import React, { ReactNode } from "react";
import { type PressableProps, type StyleProp, type TextStyle, type ViewStyle } from "react-native";
import {
  Button as GluestackButton,
  ButtonText as GluestackButtonText,
  ButtonSpinner as GluestackButtonSpinner
} from "@/components/ui/button/index"; // Import the gluestack implementation
import { haptic as hapticFeedback } from "@/lib/haptics";
import { useTheme } from "@/theme/ThemeProvider";
import { gluestackSchemeFor } from "@/theme/tokens";
import { contrastRatio, hexToRgb } from "./glassTokens";
import { useSpendlyDesignScope } from "./designScope";
// SPENDLY-777: imported by its virtual module name, resolved per-product by
// metro.config.js — never `./ButtonTamagui` directly. Button.tsx is shared
// by all three products, so a direct import here would statically bundle
// tamagui into Ganesh/Nutrition even though they never render this branch
// (Metro bundles by static imports, not the runtime
// `designScope === "tamagui"` check below). See
// docs/SPENDLY-777-tamagui-core-toast.md.
import ButtonTamagui from "button-tamagui-item";
import { resolveButtonTamaguiColors } from "./tamaguiVariantColors";

export type ButtonVariant =
  | "primary"
  | "filled"
  | "secondary"
  | "outline"
  | "destructive"
  | "ghost"
  | "text"
  | "tonal"
  | "elevated";

export type ButtonSize = "sm" | "md" | "lg" | "icon";

export type ButtonProps = Omit<PressableProps, "children" | "style"> & {
  children?: ReactNode;
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  haptic?: boolean;
  style?: StyleProp<ViewStyle>;
  /**
   * Lines a string label may use before it is cut (default 1). Opt in for a
   * long label that would otherwise truncate on a phone; it stays centred.
   */
  labelLines?: number;
};

export function Button({
  children,
  variant = "primary",
  size = "md",
  loading = false,
  haptic = true,
  disabled,
  onPress,
  style,
  labelLines = 1,
  ...props
}: ButtonProps) {
  const { theme, themeName } = useTheme();
  const designScope = useSpendlyDesignScope();
  const isDisabled = disabled || loading;

  const handlePress = (e: any) => {
    if (isDisabled) return;
    if (haptic) {
      hapticFeedback.light().catch(() => undefined);
    }
    onPress?.(e);
  };

  // Map legacy variants to Gluestack v5 variants
  let mappedVariant: "default" | "destructive" | "outline" | "secondary" | "ghost" | "link" = "default";
  
  if (variant === "destructive") mappedVariant = "destructive";
  else if (variant === "outline") mappedVariant = "outline";
  else if (variant === "secondary" || variant === "tonal") mappedVariant = "secondary";
  else if (variant === "ghost" || variant === "text") mappedVariant = "ghost";
  // primary, filled, elevated fall back to 'default'

  let mappedSize: "default" | "sm" | "lg" | "icon" = "default";
  if (size === "sm") mappedSize = "sm";
  else if (size === "lg") mappedSize = "lg";
  else if (size === "icon") mappedSize = "icon";

  // Gluestack's default sizes are desktop-dense (~36dp, rounded-md). Keep the
  // pre-Gluestack Spendly contract — pill shape and 48dp touch targets — so
  // swapping a screen onto Button never shrinks its tap area (SPENDLY-152).
  const sizeStyle: ViewStyle = {
    minHeight: size === "sm" ? 40 : size === "lg" ? 54 : 48,
    minWidth: size === "icon" ? 48 : undefined,
    paddingVertical: size === "lg" ? 14 : size === "md" ? 10 : 8,
    paddingHorizontal: size === "sm" ? 14 : size === "lg" ? 24 : size === "icon" ? 8 : 18,
    borderRadius: theme.radius.full,
  };
  const tonalStyle: ViewStyle | undefined =
    variant === "tonal"
      ? { backgroundColor: theme.colors.secondaryContainer }
      : variant === "elevated"
        ? { backgroundColor: theme.colors.card, ...theme.elevation[1] }
        : undefined;

  // A bright action colour (Sunset's orange, SPENDLY-677) fills buttons well
  // but is too light as text on a card; fall back to the tint, which reads.
  const primaryText =
    contrastRatio(hexToRgb(theme.colors.primary), hexToRgb(theme.colors.card)) >= 4.5
      ? theme.colors.primary
      : theme.colors.tint;
  const labelColor =
    variant === "text" || variant === "ghost" || variant === "outline"
      ? primaryText
      : variant === "tonal"
        ? theme.colors.onSecondaryContainer
        : undefined;
  const labelStyle: TextStyle = {
    fontSize: size === "sm" ? theme.typography.xs : size === "lg" ? theme.typography.md : theme.typography.sm,
    fontFamily: theme.fontFamily.semibold,
    ...(labelColor ? { color: labelColor } : null),
  };

  // Tamagui-path only background+text colours, replicating exactly what
  // Gluestack's own variant CSS (components/ui/button/index.tsx's
  // `buttonStyle`/`buttonTextStyle` tva()) already renders for the legacy
  // path via theme CSS variables — the legacy path is untouched and keeps
  // getting its colours from that CSS, not from this. See
  // tamaguiVariantColors.ts (unit tested in lib/tamaguiVariantColors.test.ts).
  const { backgroundColor: tamaguiBackgroundColor, textColor: tamaguiLabelColor } = resolveButtonTamaguiColors(
    variant,
    theme.colors,
    labelColor
  );

  if (designScope === "tamagui") {
    return (
      <ButtonTamagui
        variant={variant}
        size={size}
        loading={loading}
        isDisabled={isDisabled}
        onPress={handlePress}
        style={[sizeStyle, tonalStyle, { backgroundColor: tamaguiBackgroundColor }, style]}
        labelStyle={{ ...labelStyle, color: tamaguiLabelColor }}
        labelLines={labelLines}
        {...props}
      >
        {children}
      </ButtonTamagui>
    );
  }

  return (
    <GluestackButton
      variant={mappedVariant}
      scheme={gluestackSchemeFor(themeName)}
      size={mappedSize}
      isDisabled={isDisabled}
      onPress={handlePress}
      accessibilityState={{ disabled: isDisabled, busy: loading }}
      style={[sizeStyle, tonalStyle, style] as any}
      {...props}
    >
      {loading && <GluestackButtonSpinner color={labelColor} />}
      {typeof children === "string" ? (
        <GluestackButtonText
          style={labelLines > 1 ? [labelStyle, { flexShrink: 1, textAlign: "center" }] : labelStyle}
          numberOfLines={labelLines}
        >
          {children}
        </GluestackButtonText>
      ) : (
        children
      )}
    </GluestackButton>
  );
}
