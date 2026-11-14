// P3 — celebration/party glyph; no equivalent found in Iconoir (searched; closest was "Sparks", a different metaphor).
import { Circle, Path } from "react-native-svg";
import { CustomIconFrame, type CustomIconProps } from "./CustomIconBase";

export default function PartyPopper({ color = "#000000", ...props }: CustomIconProps) {
  return (
    <CustomIconFrame {...props}>
      {(strokeWidth) => (
        <>
          <Path
            d="M4 20L8 8L16 12L4 20Z"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Path d="M14 4L15.3 6" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" />
          <Path d="M18.3 7L20 8" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" />
          <Path d="M17 11H19.3" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" />
          <Circle cx="19.5" cy="4" r="0.8" fill={color} />
        </>
      )}
    </CustomIconFrame>
  );
}
