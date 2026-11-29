// SPENDLY-777: Tamagui-backed internals for components/ui/Input.tsx,
// rendered only when SpendlyDesignScope === 'tamagui'. Deliberately plain
// composition (YStack/Label/Input/SizableText), not @tamagui/field's
// Field/FieldLabel/FieldError — those are built around field CONTEXT
// (useFieldControl/useFieldState), which belongs to Stage E's React Hook
// Form integration, not this prop-driven wrapper. The legacy Gluestack
// path in Input.tsx is untouched.
//
// Uses explicit theme values via plain style props (matching how
// ButtonTamagui.tsx already works) rather than Tamagui's "$token" shorthand
// strings — those need the optional compiler's string->token resolution
// for several of these exact prop/value combinations under strict typing,
// and this app runs Tamagui WITHOUT the compiler by design (see
// docs/ui-modernization/TAMAGUI_COMPATIBILITY_REPORT.md). Plain values are
// unambiguous either way.
import type { ReactNode } from "react";
import { StyleSheet, type StyleProp, type TextInputProps, type ViewStyle } from "react-native";
import { Input as TamaguiInput, SizableText, XStack, YStack } from "tamagui";

import { splitAccessibilityProps } from "@/lib/tamaguiAccessibility";
import type { ColorTokens } from "@/theme/tokens";

export type InputTamaguiProps = TextInputProps & {
  label?: string;
  error?: string;
  helperText?: string;
  leadingIcon?: ReactNode;
  trailingIcon?: ReactNode;
  containerStyle?: StyleProp<ViewStyle>;
  colors: ColorTokens;
  fontFamily: string;
  labelFontFamily: string;
};

export function InputTamagui({
  label,
  error,
  helperText,
  leadingIcon,
  trailingIcon,
  style,
  containerStyle,
  onFocus,
  onBlur,
  editable,
  colors,
  fontFamily,
  labelFontFamily,
  ...props
}: InputTamaguiProps) {
  const isInvalid = Boolean(error);
  const isDisabled = editable === false;
  // SPENDLY-777 hotfix: see the matching comment in ButtonTamagui.tsx —
  // Tamagui's web renderer needs a flattened style object, never a raw
  // array (StyleProp<ViewStyle> callers commonly pass).
  const flatContainerStyle = StyleSheet.flatten(containerStyle);
  const flatInputStyle = StyleSheet.flatten([
    {
      fontFamily,
      minWidth: 0,
      paddingHorizontal: leadingIcon || trailingIcon ? 0 : 12,
      borderWidth: 0,
      backgroundColor: "transparent",
    },
    style,
  ]);
  // SPENDLY-777 hotfix: see lib/tamaguiAccessibility.ts — RN accessibility
  // props forwarded raw onto Tamagui's web Input reach the DOM as literal
  // attributes, which React logs as a console.error.
  const { ariaProps, rest: domSafeProps } = splitAccessibilityProps(props as Record<string, unknown>);

  return (
    <YStack style={flatContainerStyle as any} opacity={isDisabled ? 0.5 : 1}>
      {label ? (
        <SizableText style={{ fontFamily: labelFontFamily, marginBottom: 4, color: colors.foreground }}>
          {label}
        </SizableText>
      ) : null}
      <XStack
        alignItems="center"
        style={{
          minHeight: 52,
          borderWidth: 1,
          borderRadius: 12,
          borderColor: isInvalid ? colors.destructive : colors.border,
          paddingHorizontal: leadingIcon || trailingIcon ? 8 : undefined,
        }}
      >
        {leadingIcon ? <XStack style={{ paddingLeft: 4 }}>{leadingIcon}</XStack> : null}
        <TamaguiInput
          flex={1}
          onFocus={onFocus as any}
          onBlur={onBlur as any}
          disabled={isDisabled}
          aria-invalid={isInvalid}
          aria-label={ariaProps["aria-label"] as string | undefined}
          style={flatInputStyle as any}
          {...(domSafeProps as any)}
        />
        {trailingIcon ? <XStack style={{ paddingRight: 4 }}>{trailingIcon}</XStack> : null}
      </XStack>
      {error ? (
        <SizableText style={{ color: colors.destructive, fontFamily: labelFontFamily, marginTop: 4 }}>
          {error}
        </SizableText>
      ) : helperText ? (
        <SizableText style={{ color: colors.mutedForeground, fontFamily, marginTop: 4 }}>{helperText}</SizableText>
      ) : null}
    </YStack>
  );
}

// Default export: this is what the `input-tamagui-item` virtual module
// (metro.config.js) resolves to for Expense builds. components/ui/Input.tsx
// imports only from that virtual name, never this path directly, so
// Ganesh/Nutrition (which resolve the same virtual name to
// InputTamaguiStub.tsx instead) never statically reach tamagui through the
// shared Input component. See docs/SPENDLY-777-tamagui-core-toast.md.
export default InputTamagui;
