// SPENDLY-777: Tamagui-backed internals for components/ui/Button.tsx,
// rendered only when SpendlyDesignScope === 'tamagui' (the Expense shell).
// Every style/colour computation is shared with the legacy path in
// Button.tsx — this file only swaps which primitive renders the result, so
// behaviour (variant mapping, haptics, sizing, disabled/loading state)
// cannot drift between the two paths.
import type { GestureResponderEvent, StyleProp, TextStyle, ViewStyle } from "react-native";
import { Button as TamaguiButtonFrame, ButtonText as TamaguiButtonText, Spinner } from "tamagui";

import type { ButtonSize, ButtonVariant } from "./Button";

export type ButtonTamaguiProps = {
  children?: React.ReactNode;
  variant: ButtonVariant;
  size: ButtonSize;
  loading: boolean;
  isDisabled: boolean;
  onPress?: (e: GestureResponderEvent) => void;
  style?: StyleProp<ViewStyle>;
  labelStyle: TextStyle;
  labelLines: number;
  [key: string]: unknown;
};

export function ButtonTamagui({
  children,
  variant,
  size,
  loading,
  isDisabled,
  onPress,
  style,
  labelStyle,
  labelLines,
  ...rest
}: ButtonTamaguiProps) {
  // Tamagui's own `variant` only knows "outlined" | "quiet"; everything else
  // (colour, tonal/elevated backgrounds) comes through as plain style, same
  // as the Gluestack path's `style={[sizeStyle, tonalStyle, style]}`.
  const tamaguiVariant = variant === "outline" ? "outlined" : variant === "ghost" || variant === "text" ? "quiet" : undefined;

  return (
    <TamaguiButtonFrame
      variant={tamaguiVariant}
      disabled={isDisabled}
      onPress={onPress as (e: unknown) => void}
      accessibilityState={{ disabled: isDisabled, busy: loading }}
      style={style as any}
      {...rest}
    >
      {loading && <Spinner color={labelStyle.color as string} size="small" />}
      {typeof children === "string" ? (
        <TamaguiButtonText
          style={(labelLines > 1 ? [labelStyle, { flexShrink: 1, textAlign: "center" as const }] : labelStyle) as any}
          numberOfLines={labelLines}
        >
          {children}
        </TamaguiButtonText>
      ) : (
        children
      )}
    </TamaguiButtonFrame>
  );
}

// Default export: this is what the `button-tamagui-item` virtual module
// (metro.config.js) resolves to for Expense builds. components/ui/Button.tsx
// imports only from that virtual name, never this path directly, so
// Ganesh/Nutrition (which resolve the same virtual name to
// ButtonTamaguiStub.tsx instead) never statically reach tamagui through the
// shared Button component. See docs/SPENDLY-777-tamagui-core-toast.md.
export default ButtonTamagui;
