// P3 — category glyph (baby/childcare spending); no equivalent found in Iconoir.
import { Circle, Path } from "react-native-svg";
import { CustomIconFrame, type CustomIconProps } from "./CustomIconBase";

export default function Baby({ color = "#000000", ...props }: CustomIconProps) {
  return (
    <CustomIconFrame {...props}>
      {(strokeWidth) => (
        <>
          <Circle cx="12" cy="12" r="8" stroke={color} strokeWidth={strokeWidth} />
          <Circle cx="9" cy="10" r="0.8" fill={color} />
          <Circle cx="15" cy="10" r="0.8" fill={color} />
          <Path
            d="M8.5 14.5C9.5 16 10.7 16.5 12 16.5C13.3 16.5 14.5 16 15.5 14.5"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
          />
          <Path
            d="M9 7C9.5 5.8 10.6 5 12 5C13.4 5 14.5 5.8 15 7"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
          />
        </>
      )}
    </CustomIconFrame>
  );
}
