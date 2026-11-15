// SPENDLY-777: Tamagui-backed internals for components/ui/Card.tsx,
// rendered only when SpendlyDesignScope === 'tamagui' (the Expense shell).
// The Gluestack shell this replaces exists only to apply a 16dp default
// padding (Tailwind p-4) unless flushShell/compact cancels it with a
// className override. A plain YStack has no such default to cancel — no
// Tamagui equivalent of the p-4/className problem exists here.
import type { ReactNode } from "react";
import type { StyleProp, ViewStyle } from "react-native";
import { YStack } from "tamagui";

export interface CardTamaguiProps {
  testID?: string;
  flushShell: boolean;
  density: string;
  containerStyle: StyleProp<ViewStyle>;
  children: ReactNode;
}

export function CardTamagui({ testID, flushShell, density, containerStyle, children }: CardTamaguiProps) {
  return (
    <YStack testID={testID} style={[{ padding: flushShell || density === "compact" ? 0 : 16 }, containerStyle] as any}>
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
