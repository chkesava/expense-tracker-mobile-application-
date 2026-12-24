import { useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { ChevronLeft, ChevronRight } from "lucide-react-native";

import { ErrorState } from "@/components/common/ErrorState";
import { LoadingState } from "@/components/common/LoadingState";
import { Section } from "@/components/dashboard/primitives";
import { Button } from "@/components/ui/Button";
import { Chip } from "@/components/ui/Chip";
import { useGhostMoney } from "@/hooks/useGhostMoney";
import { useGroupFundMonth } from "@/hooks/useGroupFundMonth";
import { useSettings } from "@/providers/SettingsProvider";
import type { GroupFund } from "@/shared/types/groupFund";
import type { GroupLoan } from "@/shared/types/groupFundLoan";
import { formatMonthLabel } from "@/shared/utils/dateDisplay";
import { shiftMonthKey, todayDateKey } from "@/shared/utils/dates";
import { groupLoanMemberDues } from "@/shared/utils/groupLoanMath";
import type { MemberMonthState } from "@/shared/utils/groupFundMath";
import { useTheme } from "@/theme/ThemeProvider";

const STATE_LABEL: Record<MemberMonthState, string> = { paid: "Paid", partial: "Partly paid", unpaid: "Not paid" };

export type GroupFundLoanDuesSectionProps = {
  fund: GroupFund;
  loan: GroupLoan;
  currency: string;
  /** Open the contribution sheet, scoped to the loan's own repayment purpose. */
  onCollect?: (memberId: string, period: string, pending: number) => void;
};

/**
 * Group Loan Phase 4F: who has paid their share of this month's installment
 * toward the loan — **member dues collected into the fund**, never the
 * loan's actual bank repayments (shown on the Loan Overview screen's own
 * "Repayment progress (actual)" section instead; this section never reads or
 * shows `loan.totals`). Mirrors `GroupFundMonthSection`'s own month-stepper
 * and row layout exactly; only the underlying data source differs
 * (`groupLoanMemberDues`, not `groupFundMonthSummary`, since a loan's
 * repayment purpose never has `purpose.expectedPerMember` set — its expected
 * share is the loan's own installment split across whichever allocation is
 * effective that month, and changes over time without rewriting past months).
 */
export function GroupFundLoanDuesSection({ fund, loan, currency, onCollect }: GroupFundLoanDuesSectionProps) {
  const { theme } = useTheme();
  const { settings } = useSettings();
  const money = useGhostMoney(currency);
  const currentPeriod = todayDateKey().slice(0, 7);
  const [period, setPeriod] = useState(loan.firstPeriod > currentPeriod ? loan.firstPeriod : currentPeriod);
  const month = useGroupFundMonth(fund.id, period, fund.version);
  const dues = useMemo(() => groupLoanMemberDues(loan, fund, month.events, period), [loan, fund, month.events, period]);

  const canGoBack = period > loan.firstPeriod;
  const canGoForward = period < currentPeriod;
  const muted = { color: theme.colors.mutedForeground };
  const stateColor = (state: MemberMonthState) =>
    state === "paid" ? theme.colors.success : state === "partial" ? theme.colors.warning : theme.colors.destructive;

  const stepper = (
    <View style={styles.stepper}>
      <Button variant="ghost" size="icon" onPress={() => setPeriod(shiftMonthKey(period, -1))} disabled={!canGoBack} accessibilityLabel="Previous month">
        <ChevronLeft size={18} color={canGoBack ? theme.colors.foreground : theme.colors.mutedForeground} />
      </Button>
      <Text style={[styles.month, { color: theme.colors.foreground }]} accessibilityLiveRegion="polite">
        {formatMonthLabel(period, settings.dateFormat, { long: true })}
      </Text>
      <Button variant="ghost" size="icon" onPress={() => setPeriod(shiftMonthKey(period, 1))} disabled={!canGoForward} accessibilityLabel="Next month">
        <ChevronRight size={18} color={canGoForward ? theme.colors.foreground : theme.colors.mutedForeground} />
      </Button>
    </View>
  );

  let body;
  if (month.error) {
    body = <ErrorState title="Couldn't load this month" description={month.error.message} onRetry={month.error.retryable ? month.retry : undefined} />;
  } else if (month.loading) {
    body = <LoadingState variant="spinner" />;
  } else if (!dues.dues) {
    body = <Text style={muted}>No installment or allocation is in force for this month.</Text>;
  } else if (dues.rows.length === 0) {
    body = <Text style={muted}>No one is allocated to this loan for this month.</Text>;
  } else {
    body = (
      <View style={{ gap: 6 }}>
        <Text style={[styles.detail, muted]}>
          {`collected ${money(dues.collected)} of ${money(dues.expectedTotal)}`}
          {dues.pending > 0 ? ` · ${money(dues.pending)} pending` : ""}
        </Text>
        <View>
          {dues.rows.map((row, i) => {
            const member = fund.members.find((m) => m.id === row.memberId);
            const canCollect = Boolean(onCollect) && row.state !== "paid" && fund.status !== "archived";
            return (
              <Pressable
                key={row.memberId}
                onPress={canCollect ? () => onCollect!(row.memberId, period, row.pending) : undefined}
                disabled={!canCollect}
                accessibilityRole={canCollect ? "button" : undefined}
                accessibilityLabel={`${member?.name ?? "Member"}, ${STATE_LABEL[row.state]}, ${money(row.received)} of ${money(row.expected)}${canCollect ? ". Record their payment" : ""}`}
                style={[styles.row, i < dues.rows.length - 1 && { borderBottomWidth: StyleSheet.hairlineWidth, borderColor: theme.colors.border }]}
              >
                <View style={styles.flex}>
                  <Text style={[styles.name, { color: theme.colors.foreground }]}>{member?.name ?? "Member"}</Text>
                  <Text style={[styles.detail, muted]}>
                    {row.state === "paid" ? `${money(row.received)} received` : `${money(row.received)} of ${money(row.expected)} · ${money(row.pending)} due`}
                  </Text>
                </View>
                <Chip label={STATE_LABEL[row.state]} size="sm" selected appearance="tonal" accentColor={stateColor(row.state)} />
              </Pressable>
            );
          })}
        </View>
      </View>
    );
  }

  return (
    <Section title="Member dues" subtitle="What members owe the fund toward this loan — not the bank repayment itself">
      <View style={{ gap: theme.space.sm }}>
        {stepper}
        {body}
      </View>
    </Section>
  );
}

const styles = StyleSheet.create({
  stepper: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  month: { fontSize: 15, fontWeight: "700", minWidth: 140, textAlign: "center" },
  detail: { fontSize: 12 },
  row: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 10 },
  name: { fontSize: 14, fontWeight: "600" },
  flex: { flex: 1 },
});
