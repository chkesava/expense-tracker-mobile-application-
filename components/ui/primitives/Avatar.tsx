// SPENDLY-777: new Tamagui-only primitive (image-with-fallback circle),
// backed by @tamagui/avatar. No legacy twin.
import { Avatar as TamaguiAvatar, SizableText } from "tamagui";

import { useTheme } from "@/theme/ThemeProvider";

export interface AvatarProps {
  /** Image URI; falls back to initials when absent or on load failure. */
  uri?: string;
  /** Shown while the image is missing/loading (e.g. initials). */
  fallback: string;
  size?: number;
}

export function Avatar({ uri, fallback, size = 40 }: AvatarProps) {
  const { theme } = useTheme();
  return (
    <TamaguiAvatar circular size={size}>
      {uri ? <TamaguiAvatar.Image src={uri} /> : null}
      <TamaguiAvatar.Fallback
        style={{
          backgroundColor: theme.colors.secondaryContainer,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <SizableText style={{ color: theme.colors.onSecondaryContainer, fontFamily: theme.fontFamily.semibold }}>
          {fallback}
        </SizableText>
      </TamaguiAvatar.Fallback>
    </TamaguiAvatar>
  );
}
