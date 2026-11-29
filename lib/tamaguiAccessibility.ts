// SPENDLY-777 hotfix: Tamagui's web primitives forward unrecognized props
// straight onto the DOM node instead of translating them the way
// react-native-web's own Pressable/TextInput do — so RN-only accessibility
// props (`accessibilityRole`, `accessibilityLabel`, `accessibilityState`, …)
// reached the DOM as literal attributes, which React logs as a
// `console.error`. The app's own log-box pipeline treats any render-time
// `console.error` as an in-place failure, so every Button/Input call site
// that passes these — effectively all of them, since they're good a11y
// practice — rendered as an empty box on first paint. See
// docs/SPENDLY-777-tamagui-core-toast.md.
//
// Splits any RN-style props object into real DOM/ARIA props (safe to spread
// onto a Tamagui primitive) and the remaining, unrelated props.
export interface SplitAccessibilityResult {
  ariaProps: Record<string, unknown>;
  rest: Record<string, unknown>;
}

export function splitAccessibilityProps(props: Record<string, unknown>): SplitAccessibilityResult {
  const ariaProps: Record<string, unknown> = {};
  const rest: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(props)) {
    if (key === "accessibilityRole") {
      ariaProps.role = value;
    } else if (key === "accessibilityLabel") {
      ariaProps["aria-label"] = value;
    } else if (key === "accessibilityState" && value && typeof value === "object") {
      const state = value as Record<string, unknown>;
      if ("disabled" in state) ariaProps["aria-disabled"] = state.disabled;
      if ("busy" in state) ariaProps["aria-busy"] = state.busy;
      if ("selected" in state) ariaProps["aria-selected"] = state.selected;
      if ("checked" in state) ariaProps["aria-checked"] = state.checked;
      if ("expanded" in state) ariaProps["aria-expanded"] = state.expanded;
    } else if (key === "accessibilityRequired") {
      ariaProps["aria-required"] = value;
    } else if (key.startsWith("accessibility") || key === "accessible") {
      // Any other RN-only accessibility prop (accessibilityHint,
      // accessibilityValue, accessibilityElementsHidden, …): no direct DOM
      // equivalent worth guessing at here. Dropped, not forwarded raw.
    } else {
      rest[key] = value;
    }
  }

  return { ariaProps, rest };
}
