// P3 — Iconoir has UserXmark but no minus variant.
import { Circle, Path } from "react-native-svg";
import { CustomIconFrame, type CustomIconProps } from "./CustomIconBase";

export default function UserMinus({ color = "#000000", ...props }: CustomIconProps) {
  return (
    <CustomIconFrame {...props}>
      {(strokeWidth) => (
        <>
          <Circle cx="9" cy="7" r="4" stroke={color} strokeWidth={strokeWidth} />
          <Path
            d="M2 21V19C2 15.7 4.7 13 8 13H10C13.3 13 16 15.7 16 19V21"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Path d="M18 11H22" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" />
        </>
      )}
    </CustomIconFrame>
  );
}
