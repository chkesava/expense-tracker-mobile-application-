import React from "react";
import { type StyleProp, type TextInputProps, type ViewStyle, View } from "react-native";
import { useTheme } from "@/theme/ThemeProvider";
import { gluestackSchemeFor } from "@/theme/tokens";
import { Input as GluestackInput, InputField as GluestackInputField, InputSlot as GluestackInputSlot } from "@/components/ui/input/index";
import { FormControl as GluestackFormControl, FormControlLabel as GluestackFormControlLabel, FormControlLabelText as GluestackFormControlLabelText, FormControlError as GluestackFormControlError, FormControlErrorText as GluestackFormControlErrorText, FormControlHelper as GluestackFormControlHelper, FormControlHelperText as GluestackFormControlHelperText } from "@/components/ui/form-control/index";
import { useSpendlyDesignScope } from "./designScope";
// SPENDLY-777: imported by its virtual module name, resolved per-product by
// metro.config.js — never `./InputTamagui` directly. Input.tsx is shared by
// all three products, so a direct import here would statically bundle
// tamagui into Ganesh/Nutrition even though they never render this branch
// (Metro bundles by static imports, not the runtime
// `designScope === "tamagui"` check below). See
// docs/SPENDLY-777-tamagui-core-toast.md.
import InputTamagui from "input-tamagui-item";

export type InputProps = TextInputProps & {
  label?: string;
  error?: string;
  helperText?: string;
  leadingIcon?: React.ReactNode;
  trailingIcon?: React.ReactNode;
  containerStyle?: StyleProp<ViewStyle>;
};

/**
 * Shared text field (Expense, Nutrition and Ganesh Seva).
 *
 * SPENDLY-548: the Gluestack text styles use `font-body`, i.e.
 * `var(--font-sans)`, which nothing defines. On web that fell back to the
 * browser's default serif; on native, to the system font. Label, helper,
 * error and field text now take the theme font explicitly, the way every
 * other Spendly and Ganesh Seva text does. A caller's `style` still wins.
 */
export function Input({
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
  ...props
}: InputProps) {
  const { theme, themeName } = useTheme();
  const designScope = useSpendlyDesignScope();
  const isInvalid = Boolean(error);
  const isDisabled = editable === false;

  if (designScope === "tamagui") {
    return (
      <InputTamagui
        label={label}
        error={error}
        helperText={helperText}
        leadingIcon={leadingIcon}
        trailingIcon={trailingIcon}
        style={style}
        containerStyle={containerStyle}
        onFocus={onFocus}
        onBlur={onBlur}
        editable={editable}
        colors={theme.colors}
        fontFamily={theme.fontFamily.regular}
        labelFontFamily={theme.fontFamily.medium}
        {...props}
      />
    );
  }

  return (
    <GluestackFormControl isInvalid={isInvalid} isDisabled={isDisabled} style={containerStyle as any}>
      {/* SPENDLY-556: a ternary, not `label &&` - label="" rendered a bare "" text node in a View. */}
      {label ? (
        <GluestackFormControlLabel className="mb-1">
          <GluestackFormControlLabelText style={{ fontFamily: theme.fontFamily.medium }}>{label}</GluestackFormControlLabelText>
        </GluestackFormControlLabel>
      ) : null}
      
      <GluestackInput className="min-h-[52px]" scheme={gluestackSchemeFor(themeName)}>
        {leadingIcon && (
          <GluestackInputSlot className="pl-3">
            {leadingIcon}
          </GluestackInputSlot>
        )}
        <GluestackInputField
          onFocus={onFocus as any}
          onBlur={onBlur as any}
          editable={editable}
          // minWidth 0: on web a text input keeps its intrinsic width, so beside
          // a leading icon (₹) it overran the box and hid a long amount's tail.
          style={[{ fontFamily: theme.fontFamily.regular, minWidth: 0 }, style] as any}
          {...props}
        />
        {trailingIcon && (
          <GluestackInputSlot className="pr-3">
            {trailingIcon}
          </GluestackInputSlot>
        )}
      </GluestackInput>

      {error ? (
        <GluestackFormControlError>
          <GluestackFormControlErrorText style={{ fontFamily: theme.fontFamily.medium }}>{error}</GluestackFormControlErrorText>
        </GluestackFormControlError>
      ) : helperText ? (
        <GluestackFormControlHelper>
          <GluestackFormControlHelperText style={{ fontFamily: theme.fontFamily.regular }}>{helperText}</GluestackFormControlHelperText>
        </GluestackFormControlHelper>
      ) : null}
    </GluestackFormControl>
  );
}
