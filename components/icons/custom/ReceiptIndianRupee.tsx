// P0 — Receipt + Rupee combined (the rupee mark sits where the item lines go).
import { Path } from "react-native-svg";
import { CustomIconFrame, type CustomIconProps } from "./CustomIconBase";

export default function ReceiptIndianRupee({ color = "#000000", ...props }: CustomIconProps) {
  return (
    <CustomIconFrame {...props}>
      {(strokeWidth) => (
        <>
          <Path
            d="M5 3H19V21L17 19.5L15 21L13 19.5L11 21L9 19.5L7 21L5 19.5V3Z"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Path d="M8 7H16" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" />
          <Path
            d="M9.5 10.5C9.5 10.5 14.5 10.5 14.5 12.8C14.5 15 9.5 15.5 9.5 15.5L14.5 18"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      )}
    </CustomIconFrame>
  );
}
