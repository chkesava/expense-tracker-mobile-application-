// SPENDLY-777: Ganesh Seva/Nutrition Tracker's resolution of the
// "toast-tamagui-item" virtual module (see metro.config.js). Imports
// nothing from tamagui or iconoir-react-native, so those two libraries
// never reach these products' bundles via the shared lib/toast.tsx —
// verified via a direct bundle grep (an earlier version of this story,
// before this split, leaked ~100 Tamagui modules + Iconoir into both
// bundles; see docs/SPENDLY-777-tamagui-core-toast.md for the full story).
//
// Never actually rendered: lib/toast.tsx only renders this component when
// SpendlyDesignScope === 'tamagui', which only the Expense shell ever
// sets — Ganesh/Nutrition never reach this branch at runtime either. This
// file exists purely so their build has *something* to statically resolve
// in Tamagui's place.
import type { ToastItemTamaguiProps } from "./ToastItemTamagui";

function ToastItemStub(_props: ToastItemTamaguiProps): null {
  return null;
}

export default ToastItemStub;
