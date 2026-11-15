// P2 — no ID-card glyph in Iconoir (searched "Id", "Passport").
import { Circle, Path, Rect } from "react-native-svg";
import { CustomIconFrame, type CustomIconProps } from "./CustomIconBase";

export default function IdCard({ color = "#000000", ...props }: CustomIconProps) {
  return (
    <CustomIconFrame {...props}>
      {(strokeWidth) => (
        <>
          <Rect x="3" y="5" width="18" height="14" rx="2" stroke={color} strokeWidth={strokeWidth} />
          <Circle cx="8" cy="10.5" r="2" stroke={color} strokeWidth={strokeWidth} />
          <Path
            d="M5.5 17C5.5 14.5 6.5 13.5 8 13.5C9.5 13.5 10.5 14.5 10.5 17"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
          />
          <Path d="M13 9H18" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" />
          <Path d="M13 12.5H18" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" />
          <Path d="M13 16H16" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" />
        </>
      )}
    </CustomIconFrame>
  );
}
