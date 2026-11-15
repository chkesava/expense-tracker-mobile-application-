// P3 — radio-style dot-in-circle; not confirmed absent from Iconoir, verify before next use.
import { Circle } from "react-native-svg";
import { CustomIconFrame, type CustomIconProps } from "./CustomIconBase";

export default function CircleDot({ color = "#000000", ...props }: CustomIconProps) {
  return (
    <CustomIconFrame {...props}>
      {(strokeWidth) => (
        <>
          <Circle cx="12" cy="12" r="9" stroke={color} strokeWidth={strokeWidth} />
          <Circle cx="12" cy="12" r="2.5" fill={color} />
        </>
      )}
    </CustomIconFrame>
  );
}
