// SPENDLY-778: Ganesh Seva/Nutrition Tracker's resolution of the
// "dialog-tamagui-item" virtual module (see metro.config.js). Imports
// nothing from tamagui, so it never reaches these products' bundles via
// the shared components/common/Dialog.tsx — Ganesh's own seva/[id].tsx
// consumer stays on the legacy Gluestack path (its design scope is never
// 'tamagui'), so this is never actually rendered either.
import type { DialogTamaguiProps } from "./DialogTamagui";

function DialogTamaguiStub(_props: DialogTamaguiProps): null {
  return null;
}

export default DialogTamaguiStub;
