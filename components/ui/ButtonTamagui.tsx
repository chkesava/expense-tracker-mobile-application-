// SPENDLY-777: Tamagui-backed internals for components/ui/Button.tsx,
// rendered only when SpendlyDesignScope === 'tamagui' (the Expense shell).
// Every style/colour computation is shared with the legacy path in
// Button.tsx — this file only swaps which primitive renders the result, so
// behaviour (variant mapping, haptics, sizing, disabled/loading state)
// cannot drift between the two paths.
import { StyleSheet, type GestureResponderEvent, type StyleProp, type TextStyle, type ViewStyle } from "react-native";
import { Button as TamaguiButtonFrame, ButtonText as TamaguiButtonText, Spinner } from "tamagui";

import { splitAccessibilityProps } from "@/lib/tamaguiAccessibility";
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
  // SPENDLY-777 hotfix: Tamagui's web renderer applies `style` to the DOM
  // node directly rather than calling RN's StyleSheet.flatten() first — a
  // raw array (as every caller here passes, e.g.
  // `style={[sizeStyle, tonalStyle, style]}`) crashed with "Failed to set
  // an indexed property [0] on 'CSSStyleDeclaration'" the moment any real
  // screen rendered a Tamagui-scoped Button. Flatten to a single object
  // before handing it to any Tamagui primitive.
  const flatStyle = StyleSheet.flatten(style);
  const flatLabelStyle = StyleSheet.flatten(
    labelLines > 1 ? [labelStyle, { flexShrink: 1, textAlign: "center" as const }] : labelStyle
  );
  // SPENDLY-777 hotfix: see lib/tamaguiAccessibility.ts — RN accessibility
  // props forwarded raw onto a Tamagui web primitive reach the DOM as
  // literal attributes, which React logs as a console.error and the app's
  // log-box pipeline then renders as an empty box in place of the button.
  const { ariaProps, rest: domSafeRest } = splitAccessibilityProps(rest);

  return (
    <TamaguiButtonFrame
      variant={tamaguiVariant}
      disabled={isDisabled}
      onPress={onPress as (e: unknown) => void}
      role={(ariaProps.role as any) ?? "button"}
      aria-label={ariaProps["aria-label"] as string | undefined}
      aria-disabled={isDisabled}
      aria-busy={loading}
      style={flatStyle as any}
      {...domSafeRest}
    >
      {loading && <Spinner color={labelStyle.color as string} size="small" />}
      {typeof children === "string" ? (
        <TamaguiButtonText
          style={flatLabelStyle as any}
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
