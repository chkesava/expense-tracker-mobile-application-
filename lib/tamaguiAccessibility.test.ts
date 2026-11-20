import { describe, expect, it } from "vitest";
import { splitAccessibilityProps } from "./tamaguiAccessibility";

describe("splitAccessibilityProps", () => {
  it("translates accessibilityRole to role", () => {
    const { ariaProps, rest } = splitAccessibilityProps({ accessibilityRole: "button" });
    expect(ariaProps.role).toBe("button");
    expect(rest).toEqual({});
  });

  it("translates accessibilityLabel to aria-label", () => {
    const { ariaProps } = splitAccessibilityProps({ accessibilityLabel: "Add expense" });
    expect(ariaProps["aria-label"]).toBe("Add expense");
  });

  it("translates accessibilityState fields to their aria- equivalents", () => {
    const { ariaProps } = splitAccessibilityProps({
      accessibilityState: { disabled: true, busy: false, selected: true, checked: false, expanded: true },
    });
    expect(ariaProps["aria-disabled"]).toBe(true);
    expect(ariaProps["aria-busy"]).toBe(false);
    expect(ariaProps["aria-selected"]).toBe(true);
    expect(ariaProps["aria-checked"]).toBe(false);
    expect(ariaProps["aria-expanded"]).toBe(true);
  });

  it("drops unmapped accessibility* props rather than forwarding them raw", () => {
    const { ariaProps, rest } = splitAccessibilityProps({
      accessibilityHint: "Opens the add-expense sheet",
      accessibilityValue: { min: 0, max: 100 },
      accessible: true,
    });
    expect(ariaProps).toEqual({});
    expect(rest).toEqual({});
  });

  it("passes through unrelated props untouched", () => {
    const { rest } = splitAccessibilityProps({ hitSlop: 8, testID: "add-btn" });
    expect(rest).toEqual({ hitSlop: 8, testID: "add-btn" });
  });

  it("mixes aria translation and passthrough in one call", () => {
    const { ariaProps, rest } = splitAccessibilityProps({
      accessibilityRole: "button",
      accessibilityLabel: "Save",
      hitSlop: 8,
    });
    expect(ariaProps).toEqual({ role: "button", "aria-label": "Save" });
    expect(rest).toEqual({ hitSlop: 8 });
  });
});
