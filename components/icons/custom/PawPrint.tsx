// P3 — category glyph (pet spending); no paw-print equivalent found in Iconoir.
import { Circle, Ellipse } from "react-native-svg";
import { CustomIconFrame, type CustomIconProps } from "./CustomIconBase";

export default function PawPrint({ color = "#000000", ...props }: CustomIconProps) {
  return (
    <CustomIconFrame {...props}>
      {(strokeWidth) => (
        <>
          <Ellipse cx="12" cy="16" rx="4.5" ry="4" stroke={color} strokeWidth={strokeWidth} />
          <Circle cx="7" cy="9" r="1.8" stroke={color} strokeWidth={strokeWidth} />
          <Circle cx="11" cy="6.5" r="1.8" stroke={color} strokeWidth={strokeWidth} />
          <Circle cx="15.5" cy="7" r="1.8" stroke={color} strokeWidth={strokeWidth} />
          <Circle cx="18.5" cy="10.5" r="1.8" stroke={color} strokeWidth={strokeWidth} />
        </>
      )}
    </CustomIconFrame>
  );
}
