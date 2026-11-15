// SPENDLY-777: Ganesh Seva/Nutrition Tracker's resolution of the
// "button-tamagui-item" virtual module (see metro.config.js). Imports
// nothing from tamagui, so it never reaches these products' bundles via
// the shared components/ui/Button.tsx.
//
// Never actually rendered: Button.tsx only renders this component when
// SpendlyDesignScope === 'tamagui', which only the Expense shell ever
// sets — Ganesh/Nutrition never reach this branch at runtime either. This
// file exists purely so their build has *something* to statically resolve
// in Tamagui's place.
import type { ButtonTamaguiProps } from "./ButtonTamagui";

function ButtonTamaguiStub(_props: ButtonTamaguiProps): null {
  return null;
}

export default ButtonTamaguiStub;
