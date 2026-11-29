// SPENDLY-778: new Tamagui-only primitive, backed by @tamagui/accordion.
import type { ReactNode } from "react";
import { Text } from "react-native";
import { Accordion as TamaguiAccordion, Square, YStack } from "tamagui";
import { ChevronDown } from "lucide-react-native";

import { useTheme } from "@/theme/ThemeProvider";

export interface AccordionItem {
  id: string;
  title: string;
  content: ReactNode;
}

export interface AccordionProps {
  items: AccordionItem[];
  /** Multiple sections open at once vs. one at a time. */
  type?: "single" | "multiple";
}

export function Accordion({ items, type = "single" }: AccordionProps) {
  const { theme } = useTheme();
  return (
    <TamaguiAccordion type={type as any} style={{ gap: 8 }}>
      {items.map((item) => (
        <TamaguiAccordion.Item
          key={item.id}
          value={item.id}
          style={{
            borderWidth: 1,
            borderColor: theme.colors.border,
            borderRadius: theme.radius.lg,
            overflow: "hidden",
          }}
        >
          <TamaguiAccordion.Trigger style={{ backgroundColor: theme.colors.card, padding: 14 }}>
            {({ open }: { open: boolean }) => (
              <YStack style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" } as any}>
                <Text style={{ fontFamily: theme.fontFamily.semibold, color: theme.colors.foreground, fontSize: 15 }}>
                  {item.title}
                </Text>
                <Square animation="quick" rotate={open ? "180deg" : "0deg"}>
                  <ChevronDown size={18} color={theme.colors.mutedForeground} />
                </Square>
              </YStack>
            )}
          </TamaguiAccordion.Trigger>
          <TamaguiAccordion.Content
            style={{ backgroundColor: theme.colors.card, paddingHorizontal: 14, paddingBottom: 14 }}
            animation="quick"
          >
            {item.content}
          </TamaguiAccordion.Content>
        </TamaguiAccordion.Item>
      ))}
    </TamaguiAccordion>
  );
}
