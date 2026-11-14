/**
 * SPENDLY-774 (Phase 2) — development-only Tamagui sandbox.
 *
 * Not linked from any navigation; reachable only by typing /tamagui-sandbox.
 * Uses static sample data — no Firebase reads or writes. The palette switcher
 * changes only this screen's Tamagui theme; it never touches the saved
 * Spendly theme (no ThemeProvider setters are called).
 */
import { useState } from "react";
import { ScrollView } from "react-native";
import {
  Button,
  Card,
  Checkbox,
  Dialog,
  H3,
  Input,
  Label,
  Paragraph,
  Popover,
  RadioGroup,
  Select,
  Separator,
  Sheet,
  SizableText,
  Spinner,
  Switch,
  Tabs,
  TextArea,
  Tooltip,
  XStack,
  YStack,
  styled,
} from "tamagui";

import { SpendlyTamaguiProvider, TAMAGUI_THEME_NAMES } from "@/components/ui/tamagui";
import { THEME_LABELS, type ThemeName } from "@/theme/tokens";

// ---- Spendly primitives built with styled() (what a real wrapper layer would export) ----

const SurfaceCard = styled(YStack, {
  name: "SpendlySurfaceCard",
  backgroundColor: "card",
  borderColor: "outline-variant",
  borderWidth: 1,
  borderRadius: "lg",
  padding: "lg",
  gap: "md",
});

const Eyebrow = styled(SizableText, {
  name: "SpendlyEyebrow",
  color: "muted-foreground",
  fontSize: 12,
  letterSpacing: 0.6,
  textTransform: "uppercase",
  fontWeight: "600",
});

const Figure = styled(SizableText, {
  name: "SpendlyFigure",
  color: "card-foreground",
  fontFamily: "heading",
  fontWeight: "700",
  fontSize: 28,
  lineHeight: 1.2, // styleCompat "web": unitless lineHeight is a multiplier, not px
  variants: {
    tone: {
      positive: { color: "success" },
      negative: { color: "destructive" },
      neutral: { color: "card-foreground" },
    },
    small: { true: { fontSize: 18 } },
  } as const,
});

const PrimaryButton = styled(Button, {
  name: "SpendlyPrimaryButton",
  backgroundColor: "primary",
  borderRadius: "md",
});

// ---- Sample data (illustrative only; not user data) ----

const INR = (n: number) => `₹${Math.abs(n).toLocaleString("en-IN")}`;
const SAMPLE_TRANSACTIONS = [
  { id: "t1", title: "Swiggy", meta: "Food · HDFC Credit Card", amount: -642 },
  { id: "t2", title: "Salary", meta: "Income · SBI Savings", amount: 145000 },
  { id: "t3", title: "BESCOM electricity", meta: "Bills · UPI", amount: -2310 },
  { id: "t4", title: "Zerodha SIP", meta: "Investments · Auto-debit", amount: -10000 },
];

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <YStack gap="md">
      <Eyebrow>{title}</Eyebrow>
      {children}
    </YStack>
  );
}

function TransactionRow({ title, meta, amount }: { title: string; meta: string; amount: number }) {
  const incoming = amount > 0;
  return (
    <XStack alignItems="center" gap="md" paddingVertical="sm">
      <YStack
        width={40}
        height={40}
        borderRadius="md"
        alignItems="center"
        justifyContent="center"
        backgroundColor="surface-variant"
      >
        <SizableText fontWeight="700" color={incoming ? "success" : "on-surface-variant"}>
          {incoming ? "↓" : "↑"}
        </SizableText>
      </YStack>
      <YStack flex={1}>
        <SizableText fontWeight="600" color="card-foreground">
          {title}
        </SizableText>
        <SizableText fontSize={12} color="muted-foreground">
          {meta}
        </SizableText>
      </YStack>
      <Figure small tone={incoming ? "positive" : "neutral"}>
        {incoming ? "+" : "−"}
        {INR(amount)}
      </Figure>
    </XStack>
  );
}

function PaletteSwitcher({ value, onChange }: { value: ThemeName; onChange: (n: ThemeName) => void }) {
  return (
    <XStack flexWrap="wrap" gap="sm">
      {TAMAGUI_THEME_NAMES.map((name) => (
        <Button
          key={name}
          size="sm"
          variant={name === value ? undefined : "outlined"}
          backgroundColor={name === value ? "primary" : undefined}
          onPress={() => onChange(name)}
        >
          <Button.Text color={name === value ? "primary-foreground" : "color"}>{THEME_LABELS[name]}</Button.Text>
        </Button>
      ))}
    </XStack>
  );
}

export default function TamaguiSandbox() {
  const [palette, setPalette] = useState<ThemeName>("midnight-emerald");
  const [sheetOpen, setSheetOpen] = useState(false);
  const [notify, setNotify] = useState(true);
  const [period, setPeriod] = useState("month");
  const [account, setAccount] = useState("hdfc");

  return (
    <SpendlyTamaguiProvider themeName={palette}>
        <YStack flex={1} backgroundColor="background">
          <ScrollView contentContainerStyle={{ padding: 16, gap: 24, maxWidth: 760, width: "100%", alignSelf: "center" }}>
            <YStack gap="xs">
              <H3 color="color">Tamagui sandbox</H3>
              <Paragraph color="muted-foreground">
                Experiment only · sample data · {THEME_LABELS[palette]}
              </Paragraph>
            </YStack>

            <Section title="Palette (all Spendly palettes)">
              <PaletteSwitcher value={palette} onChange={setPalette} />
            </Section>

            <Section title="Spendly examples">
              <SurfaceCard>
                <Eyebrow>HDFC Savings · Account balance</Eyebrow>
                <Figure>{INR(284530)}</Figure>
                <XStack gap="sm">
                  <PrimaryButton flex={1}>
                    <Button.Text color="primary-foreground">Add transaction</Button.Text>
                  </PrimaryButton>
                  <Button flex={1} variant="outlined">
                    Transfer
                  </Button>
                </XStack>
              </SurfaceCard>

              <XStack gap="md" flexWrap="wrap">
                <SurfaceCard flex={1} minWidth={220}>
                  <Eyebrow>November · Spent</Eyebrow>
                  <Figure tone="negative">{INR(48210)}</Figure>
                  <SizableText color="muted-foreground" fontSize={12}>
                    62% of ₹78,000 budget
                  </SizableText>
                  <YStack height={6} borderRadius="full" backgroundColor="surface-variant" overflow="hidden">
                    <YStack width="62%" height={6} backgroundColor="primary" />
                  </YStack>
                </SurfaceCard>
                <SurfaceCard flex={1} minWidth={220}>
                  <Eyebrow>Income vs expense</Eyebrow>
                  <XStack justifyContent="space-between">
                    <YStack>
                      <SizableText color="muted-foreground" fontSize={12}>
                        In
                      </SizableText>
                      <Figure small tone="positive">
                        {INR(145000)}
                      </Figure>
                    </YStack>
                    <YStack alignItems="flex-end">
                      <SizableText color="muted-foreground" fontSize={12}>
                        Out
                      </SizableText>
                      <Figure small tone="negative">
                        {INR(48210)}
                      </Figure>
                    </YStack>
                  </XStack>
                  <SizableText color="success" fontWeight="600">
                    Saved {INR(96790)} this month
                  </SizableText>
                </SurfaceCard>
              </XStack>

              <SurfaceCard>
                <Eyebrow>Recent transactions</Eyebrow>
                {SAMPLE_TRANSACTIONS.map((t, i) => (
                  <YStack key={t.id}>
                    {i > 0 && <Separator borderColor="outline-variant" />}
                    <TransactionRow {...t} />
                  </YStack>
                ))}
              </SurfaceCard>

              <SurfaceCard>
                <Eyebrow>Statistics</Eyebrow>
                <XStack justifyContent="space-between" flexWrap="wrap" gap="md">
                  {[
                    ["Savings rate", "66.8%"],
                    ["Avg daily spend", INR(1607)],
                    ["Net worth", INR(1842300)],
                  ].map(([label, value]) => (
                    <YStack key={label} gap="xs">
                      <SizableText color="muted-foreground" fontSize={12}>
                        {label}
                      </SizableText>
                      <Figure small>{value}</Figure>
                    </YStack>
                  ))}
                </XStack>
              </SurfaceCard>
            </Section>

            <Section title="Basic components">
              <SurfaceCard>
                <XStack gap="sm" flexWrap="wrap" alignItems="center">
                  <PrimaryButton>
                    <Button.Text color="primary-foreground">Primary</Button.Text>
                  </PrimaryButton>
                  <Button>Default</Button>
                  <Button variant="outlined">Outlined</Button>
                  <Button disabled>Disabled</Button>
                  <Spinner color="primary" />
                </XStack>
                <YStack gap="xs">
                  <Label htmlFor="amount">Amount</Label>
                  <Input id="amount" placeholder="₹0" keyboardType="decimal-pad" />
                </YStack>
                <YStack gap="xs">
                  <Label htmlFor="note">Note</Label>
                  <TextArea id="note" placeholder="What was this for?" />
                </YStack>
                <XStack alignItems="center" gap="sm">
                  <Checkbox id="split" defaultChecked>
                    <Checkbox.Indicator>
                      <SizableText>✓</SizableText>
                    </Checkbox.Indicator>
                  </Checkbox>
                  <Label htmlFor="split">Split with friends</Label>
                </XStack>
                <XStack alignItems="center" gap="sm">
                  <Switch id="notify" checked={notify} onCheckedChange={setNotify}>
                    <Switch.Thumb />
                  </Switch>
                  <Label htmlFor="notify">Bill reminders</Label>
                </XStack>
                <RadioGroup value={period} onValueChange={setPeriod} gap="sm">
                  {[
                    ["week", "This week"],
                    ["month", "This month"],
                    ["year", "This year"],
                  ].map(([value, label]) => (
                    <XStack key={value} alignItems="center" gap="sm">
                      <RadioGroup.Item value={value} id={`p-${value}`}>
                        <RadioGroup.Indicator />
                      </RadioGroup.Item>
                      <Label htmlFor={`p-${value}`}>{label}</Label>
                    </XStack>
                  ))}
                </RadioGroup>
                <Select value={account} onValueChange={setAccount}>
                  <Select.Trigger>
                    <Select.Value placeholder="Account" />
                  </Select.Trigger>
                  <Select.Adapt when="max-md">
                    <Sheet modal dismissOnSnapToBottom>
                      <Sheet.Overlay />
                      <Sheet.Container>
                        <Sheet.Background />
                        <Sheet.ScrollView>
                          <Select.Adapt.Contents />
                        </Sheet.ScrollView>
                      </Sheet.Container>
                    </Sheet>
                  </Select.Adapt>
                  <Select.Content>
                    <Select.Viewport>
                      {[
                        ["hdfc", "HDFC Savings"],
                        ["sbi", "SBI Salary"],
                        ["cash", "Cash"],
                      ].map(([value, label]) => (
                        <Select.Item key={value} value={value} textValue={label}>
                          <Select.ItemText>{label}</Select.ItemText>
                        </Select.Item>
                      ))}
                    </Select.Viewport>
                  </Select.Content>
                </Select>
              </SurfaceCard>
            </Section>

            <Section title="Interactive components">
              <SurfaceCard>
                <XStack gap="sm" flexWrap="wrap">
                  <Dialog modal>
                    <Dialog.Trigger asChild>
                      <Button>Open dialog</Button>
                    </Dialog.Trigger>
                    <Dialog.Portal>
                      <Dialog.Overlay key="overlay" opacity={0.5} />
                      <Dialog.Content key="content" gap="md" maxWidth={420} backgroundColor="card">
                        <Dialog.Title>Delete transaction?</Dialog.Title>
                        <Dialog.Description>This sample dialog does nothing. Real deletes stay in the existing flows.</Dialog.Description>
                        <XStack gap="sm" justifyContent="flex-end">
                          <Dialog.Close asChild>
                            <Button variant="outlined">Cancel</Button>
                          </Dialog.Close>
                          <Dialog.Close asChild>
                            <Button backgroundColor="destructive">
                              <Button.Text color="destructive-foreground">Delete</Button.Text>
                            </Button>
                          </Dialog.Close>
                        </XStack>
                      </Dialog.Content>
                    </Dialog.Portal>
                  </Dialog>

                  <Button onPress={() => setSheetOpen(true)}>Open sheet</Button>
                  <Sheet modal open={sheetOpen} onOpenChange={setSheetOpen} snapPoints={[45]} dismissOnSnapToBottom>
                    <Sheet.Overlay />
                    <Sheet.Handle />
                    <Sheet.Container>
                      <Sheet.Background backgroundColor="card" />
                      <YStack padding="lg" gap="md">
                        <H3 color="card-foreground">Quick add</H3>
                        <Input placeholder="₹ Amount" keyboardType="decimal-pad" />
                        <PrimaryButton onPress={() => setSheetOpen(false)}>
                          <Button.Text color="primary-foreground">Save (sample)</Button.Text>
                        </PrimaryButton>
                      </YStack>
                    </Sheet.Container>
                  </Sheet>

                  <Popover placement="bottom">
                    <Popover.Trigger asChild>
                      <Button>Popover</Button>
                    </Popover.Trigger>
                    <Popover.Content borderWidth={1} borderColor="outline-variant" backgroundColor="card">
                      <Popover.Arrow />
                      <Paragraph color="card-foreground">Due in 3 days: HDFC card bill.</Paragraph>
                    </Popover.Content>
                  </Popover>

                  <Tooltip>
                    <Tooltip.Trigger>
                      <Button variant="outlined">Tooltip</Button>
                    </Tooltip.Trigger>
                    <Tooltip.Content>
                      <Paragraph>Balance as of today</Paragraph>
                    </Tooltip.Content>
                  </Tooltip>
                </XStack>

                <Tabs defaultValue="spending" orientation="horizontal" flexDirection="column">
                  <Tabs.List>
                    <Tabs.Tab value="spending">
                      <SizableText>Spending</SizableText>
                    </Tabs.Tab>
                    <Tabs.Tab value="income">
                      <SizableText>Income</SizableText>
                    </Tabs.Tab>
                  </Tabs.List>
                  <Tabs.Content value="spending" paddingTop="md">
                    <Paragraph color="card-foreground">Top category: Food ({INR(12450)})</Paragraph>
                  </Tabs.Content>
                  <Tabs.Content value="income" paddingTop="md">
                    <Paragraph color="card-foreground">Salary credited on the 1st.</Paragraph>
                  </Tabs.Content>
                </Tabs>
              </SurfaceCard>
            </Section>
          </ScrollView>
        </YStack>
    </SpendlyTamaguiProvider>
  );
}
