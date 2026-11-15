// P0 — same gap family as Receipt.tsx, denser line pattern to differentiate.
import { Path } from "react-native-svg";
import { CustomIconFrame, type CustomIconProps } from "./CustomIconBase";

export default function ReceiptText({ color = "#000000", ...props }: CustomIconProps) {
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
          <Path d="M8 10H16" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" />
          <Path d="M8 13H14" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" />
          <Path d="M8 16H15" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" />
        </>
      )}
    </CustomIconFrame>
  );
}
