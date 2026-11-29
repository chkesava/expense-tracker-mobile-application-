// SPENDLY-778: Ganesh Seva/Nutrition Tracker's resolution of the
// "modal-tamagui-item" virtual module (see metro.config.js). Imports
// nothing from tamagui, so it never reaches these products' bundles via
// the shared components/common/Modal.tsx — the highest-traffic shared
// component in the whole epic (77 consumers across all three products).
import type { ModalTamaguiProps } from "./ModalTamagui";

function ModalTamaguiStub(_props: ModalTamaguiProps): null {
  return null;
}

export default ModalTamaguiStub;
