// SPENDLY-779: binds a React Hook Form Controller to Tamagui's Field
// (Label/Description/Error slots, aria-describedby/aria-invalid wiring
// built in — see docs/ui-modernization/TAMAGUI_FULL_COMPONENT_CATALOG.md).
// Deliberately generic over the control: callers render whatever control
// they need (Input, Select, Switch, Checkbox, RadioGroup, Slider — all
// already available in components/ui/ and components/ui/primitives/) via
// the render-prop `children`, so this file owns only the label/error/
// description chrome and the RHF binding, never a specific control's
// markup. No write-path change: `control` is whatever the caller's own
// useZodForm()/useForm() already produced.
import type { ReactNode } from "react";
import { Controller, type Control, type FieldPath, type FieldValues } from "react-hook-form";
import { Field as TamaguiField } from "tamagui";

import { useTheme } from "@/theme/ThemeProvider";

export interface FormFieldRenderArgs<TValue> {
  value: TValue;
  onChange: (value: TValue) => void;
  onBlur: () => void;
  invalid: boolean;
}

export interface FormFieldProps<TFieldValues extends FieldValues, TName extends FieldPath<TFieldValues>> {
  control: Control<TFieldValues>;
  name: TName;
  label?: string;
  description?: string;
  children: (field: FormFieldRenderArgs<TFieldValues[TName]>) => ReactNode;
}

export function FormField<TFieldValues extends FieldValues, TName extends FieldPath<TFieldValues>>({
  control,
  name,
  label,
  description,
  children,
}: FormFieldProps<TFieldValues, TName>) {
  const { theme } = useTheme();

  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => (
        <TamaguiField invalid={!!fieldState.error} style={{ gap: 6 }}>
          {label ? (
            <TamaguiField.Label style={{ fontFamily: theme.fontFamily.medium, fontSize: 13, color: theme.colors.foreground }}>
              {label}
            </TamaguiField.Label>
          ) : null}

          {children({
            value: field.value,
            onChange: field.onChange,
            onBlur: field.onBlur,
            invalid: !!fieldState.error,
          })}

          {fieldState.error ? (
            <TamaguiField.Error style={{ color: theme.colors.destructive, fontSize: 12 }}>
              {fieldState.error.message}
            </TamaguiField.Error>
          ) : description ? (
            <TamaguiField.Description style={{ color: theme.colors.mutedForeground, fontSize: 12 }}>
              {description}
            </TamaguiField.Description>
          ) : null}
        </TamaguiField>
      )}
    />
  );
}
