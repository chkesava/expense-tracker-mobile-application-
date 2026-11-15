// SPENDLY-777: Ganesh Seva/Nutrition Tracker's resolution of the
// "card-tamagui-item" virtual module (see metro.config.js). Imports
// nothing from tamagui, so it never reaches these products' bundles via
// the shared components/ui/Card.tsx.
//
// Never actually rendered: Card.tsx only renders this component when
// SpendlyDesignScope === 'tamagui', which only the Expense shell ever
// sets — Ganesh/Nutrition never reach this branch at runtime either. This
// file exists purely so their build has *something* to statically resolve
// in Tamagui's place.
import type { CardTamaguiProps } from "./CardTamagui";

function CardTamaguiStub(_props: CardTamaguiProps): null {
  return null;
}

export default CardTamaguiStub;
