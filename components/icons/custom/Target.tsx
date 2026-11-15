// P1 — goals-feature identity icon. No bullseye/target glyph in Iconoir.
import { Circle } from "react-native-svg";
import { CustomIconFrame, type CustomIconProps } from "./CustomIconBase";

export default function Target({ color = "#000000", ...props }: CustomIconProps) {
  return (
    <CustomIconFrame {...props}>
      {(strokeWidth) => (
        <>
          <Circle cx="12" cy="12" r="9" stroke={color} strokeWidth={strokeWidth} />
          <Circle cx="12" cy="12" r="5.5" stroke={color} strokeWidth={strokeWidth} />
          <Circle cx="12" cy="12" r="2" fill={color} />
        </>
      )}
    </CustomIconFrame>
  );
}
