// SPENDLY-777: pure colour-resolution for the Tamagui-rendered paths of
// ui/Button, ui/Input and ui/Card — extracted so the mapping can be unit
// tested without rendering a component (this repo's vitest scope excludes
// components/**, consistent with the rest of the codebase; see
// vitest.config.ts). These functions replicate, byte-for-byte, the colours
// the EXISTING Gluestack path already renders via its own tva() variant CSS
// (components/ui/button/index.tsx's `buttonStyle`/`buttonTextStyle`) — the
// legacy path is never changed; this is a second, independent reading of
// the same theme tokens for the new render path only.
import type { ColorTokens } from "@/theme/tokens";

import type { ButtonVariant } from "./Button";

export interface ButtonTamaguiColors {
  backgroundColor: string | undefined;
  textColor: string;
}

/**
 * @param variant the Spendly Button variant
 * @param colors the active theme's colour tokens
 * @param explicitLabelColor Button.tsx's own `labelColor` (already computed
 *   for outline/ghost/text/tonal via a contrast check) — takes priority
 *   over this function's defaults when present, exactly as the legacy path
 *   already does via `labelStyle`'s conditional spread.
 */
export function resolveButtonTamaguiColors(
  variant: ButtonVariant,
  colors: ColorTokens,
  explicitLabelColor?: string
): ButtonTamaguiColors {
  const backgroundColor =
    variant === "destructive"
      ? colors.destructive
      : variant === "secondary"
        ? colors.secondary
        : variant === "outline" || variant === "ghost" || variant === "text" || variant === "tonal" || variant === "elevated"
          ? undefined
          : colors.primary; // primary, filled

  const textColor =
    explicitLabelColor ??
    (variant === "destructive"
      ? "#FFFFFF" // Gluestack's destructive text is literally `text-white`, not a theme token
      : variant === "secondary"
        ? colors.secondaryForeground
        : colors.primaryForeground); // primary, filled, elevated

  return { backgroundColor, textColor };
}
