// P3 — backspace-key glyph; no equivalent found in Iconoir (closest was "Erase", a different metaphor).
import { Path } from "react-native-svg";
import { CustomIconFrame, type CustomIconProps } from "./CustomIconBase";

export default function Delete({ color = "#000000", ...props }: CustomIconProps) {
  return (
    <CustomIconFrame {...props}>
      {(strokeWidth) => (
        <>
          <Path
            d="M9 5H19C20.1 5 21 5.9 21 7V17C21 18.1 20.1 19 19 19H9L3 12L9 5Z"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Path d="M12 9.5L17 14.5" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" />
          <Path d="M17 9.5L12 14.5" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" />
        </>
      )}
    </CustomIconFrame>
  );
}
