// SPENDLY-777: Tamagui-backed internals for components/ui/Card.tsx,
// rendered only when SpendlyDesignScope === 'tamagui' (the Expense shell).
// The Gluestack shell this replaces exists only to apply a 16dp default
// padding (Tailwind p-4) unless flushShell/compact cancels it with a
// className override. A plain YStack has no such default to cancel — no
// Tamagui equivalent of the p-4/className problem exists here.
import type { ReactNode } from "react";
import { StyleSheet, type StyleProp, type ViewStyle } from "react-native";
import { YStack } from "tamagui";

export interface CardTamaguiProps {
  testID?: string;
  flushShell: boolean;
  density: string;
  containerStyle: StyleProp<ViewStyle>;
  children: ReactNode;
}

export function CardTamagui({ testID, flushShell, density, containerStyle, children }: CardTamaguiProps) {
  // SPENDLY-777 hotfix: see the matching comment in ButtonTamagui.tsx —
  // Tamagui's web renderer needs a flattened style object, never a raw
  // array (Card.tsx's `containerStyle` is itself already an array of
  // several style pieces).
  const flatStyle = StyleSheet.flatten([
    { padding: flushShell || density === "compact" ? 0 : 16 },
    containerStyle,
    // SPENDLY-777 hotfix: root cause confirmed via computed-style inspection
    // (not a guess) — `fill: { flex: 1 }` (dashboard/primitives.tsx, used by
    // nearly every dashboard widget) sets `flexBasis: 0%`. React Native/
    // react-native-web resolve a RN `flex: 1` leniently — the legacy
    // Gluestack path's plain `<View>` content-sizes correctly regardless.
    // Tamagui's web `YStack` is a real CSS flex container and honours
    // `flex-basis: 0%` literally: with no definite height anywhere in this
    // auto-sized column chain to grow into, EVERY "fill" descendant
    // (including non-Tamagui plain Views further down, e.g.
    // dashboard/primitives.tsx's `Section` content wrapper) collapsed to 0,
    // clipped invisible by this same card's `overflow: hidden`. `height`/
    // `minHeight: auto` alone do nothing here — `flex-basis` wins over
    // `height` on the flex main axis unless `flex-basis` is itself `auto`.
    // Resetting `flexBasis` here (last, so nothing upstream can re-set it)
    // restores content-based sizing and lets it cascade correctly to every
    // descendant, matching the legacy path.
    { flexBasis: "auto", minHeight: "auto", height: "auto" },
  ]);

  return (
    <YStack testID={testID} style={flatStyle as any}>
      {children}
    </YStack>
  );
}

// Default export: this is what the `card-tamagui-item` virtual module
// (metro.config.js) resolves to for Expense builds. components/ui/Card.tsx
// imports only from that virtual name, never this path directly, so
// Ganesh/Nutrition (which resolve the same virtual name to
// CardTamaguiStub.tsx instead) never statically reach tamagui through the
// shared Card component. See docs/SPENDLY-777-tamagui-core-toast.md.
export default CardTamagui;
