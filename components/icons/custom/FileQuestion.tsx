// P3 — page with a question mark; not found in Iconoir (page + question-mark combination).
import { Circle, Path } from "react-native-svg";
import { CustomIconFrame, type CustomIconProps } from "./CustomIconBase";

export default function FileQuestion({ color = "#000000", ...props }: CustomIconProps) {
  return (
    <CustomIconFrame {...props}>
      {(strokeWidth) => (
        <>
          <Path
            d="M14 3H6C5.4 3 5 3.4 5 4V20C5 20.6 5.4 21 6 21H18C18.6 21 19 20.6 19 20V8L14 3Z"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Path d="M14 3V8H19" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" />
          <Path
            d="M10 11C10 9.6 11.1 8.5 12.5 8.5C13.9 8.5 15 9.6 15 11C15 12 14.4 12.5 13.5 13C12.8 13.4 12.5 13.8 12.5 14.5"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Circle cx="12.5" cy="17" r="0.6" fill={color} />
        </>
      )}
    </CustomIconFrame>
  );
}
