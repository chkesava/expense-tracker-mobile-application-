// SPENDLY-778: new Tamagui-only primitive, backed by @tamagui/slider.
// A real fit for budget/goal amount sliders and date-range pickers — see
// docs/ui-modernization/TAMAGUI_FULL_COMPONENT_CATALOG.md. Single-value
// only (Tamagui's own Slider is range-capable via a value array; this
// wrapper exposes a plain single `number` since nothing in Spendly needs
// a range yet — widen this, not duplicate it, if that need shows up).
import { Slider as TamaguiSlider } from "tamagui";

import { useTheme } from "@/theme/ThemeProvider";

export interface SliderProps {
  value: number;
  onValueChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
}

export function Slider({ value, onValueChange, min = 0, max = 100, step = 1, disabled }: SliderProps) {
  const { theme } = useTheme();
  return (
    <TamaguiSlider
      value={[value]}
      onValueChange={(next: number[]) => onValueChange(next[0] ?? value)}
      min={min}
      max={max}
      step={step}
      disabled={disabled}
      style={{ opacity: disabled ? 0.5 : 1 }}
    >
      <TamaguiSlider.Track style={{ backgroundColor: theme.colors.muted }}>
        <TamaguiSlider.TrackActive style={{ backgroundColor: theme.colors.primary }} />
      </TamaguiSlider.Track>
      <TamaguiSlider.Thumb
        index={0}
        circular
        style={{ backgroundColor: theme.colors.primary, borderWidth: 2, borderColor: theme.colors.card }}
      />
    </TamaguiSlider>
  );
}
