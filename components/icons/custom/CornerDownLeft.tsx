// P3 — return/enter arrow; no equivalent found in Iconoir (closest was "Reply", a different metaphor).
import { Path } from "react-native-svg";
import { CustomIconFrame, type CustomIconProps } from "./CustomIconBase";

export default function CornerDownLeft({ color = "#000000", ...props }: CustomIconProps) {
  return (
    <CustomIconFrame {...props}>
      {(strokeWidth) => (
        <>
          <Path
            d="M20 4V11C20 13.2 18.2 15 16 15H4"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Path
            d="M9 10L4 15L9 20"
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
