// P0 — money-identity icon. No ₹ glyph in Iconoir (Dollar/Euro/Pound/Yen only).
import { Path } from "react-native-svg";
import { CustomIconFrame, type CustomIconProps } from "./CustomIconBase";

export default function IndianRupee({ color = "#000000", ...props }: CustomIconProps) {
  return (
    <CustomIconFrame {...props}>
      {(strokeWidth) => (
        <>
          <Path d="M6 4H18" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" />
          <Path d="M6 9H18" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" />
          <Path
            d="M9 4C9 4 15 4 15 8.5C15 12 9 13 9 13"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Path d="M9 13L17 20" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" />
        </>
      )}
    </CustomIconFrame>
  );
}
