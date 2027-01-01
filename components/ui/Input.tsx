import React from "react";
import { type StyleProp, type TextInputProps, type ViewStyle, View } from "react-native";
import { useTheme } from "@/theme/ThemeProvider";
import { gluestackSchemeFor } from "@/theme/tokens";
import { Input as GluestackInput, InputField as GluestackInputField, InputSlot as GluestackInputSlot } from "@/components/ui/input/index";
import { FormControl as GluestackFormControl, FormControlLabel as GluestackFormControlLabel, FormControlLabelText as GluestackFormControlLabelText, FormControlError as GluestackFormControlError, FormControlErrorText as GluestackFormControlErrorText, FormControlHelper as GluestackFormControlHelper, FormControlHelperText as GluestackFormControlHelperText } from "@/components/ui/form-control/index";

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
  const isInvalid = Boolean(error);
  const isDisabled = editable === false;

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
          // Gluestack's InputField sets `aria-label` itself (default "Input
          // Field"), which beats the `accessibilityLabel` react-native-web
          // would map; hand it the caller's label explicitly so the field
          // is announced by its name (docs/GROUP_LOAN_E2E_BUGS.md B2).
          {...(props.accessibilityLabel ? { "aria-label": props.accessibilityLabel } : null)}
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
