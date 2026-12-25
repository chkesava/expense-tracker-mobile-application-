import { useMemo } from "react";
import { StyleSheet, Text, View } from "react-native";

import { FinancialAmount } from "@/components/dashboard/FinancialAmount";
import { MetaLabel, Section } from "@/components/dashboard/primitives";
import { Button } from "@/components/ui/Button";
import { useDisplayCurrency } from "@/hooks/useDisplayCurrency";
import type { GroupFund } from "@/shared/types/groupFund";
import type { GroupLoan } from "@/shared/types/groupFundLoan";
import { formatDisplayDate, formatMonthLabel } from "@/shared/utils/dateDisplay";
import { todayDateKey } from "@/shared/utils/dates";
import { allocateEqually, allocationFor, memberDuesFor } from "@/shared/utils/groupLoanMath";
import { useSettings } from "@/providers/SettingsProvider";
import { useTheme } from "@/theme/ThemeProvider";

export type GroupLoanAllocationSectionProps = {
  fund: GroupFund;
  loan: GroupLoan;
  onPropose: () => void;
};

/**
 * Group Loan Phase 4I: who shares this loan now, and any already-approved
 * future change — distinguished as separate, clearly labeled groups
 * (requirement 9), never merged into one list. Every number here is derived
 * on the fly from the loan's own stored `allocations`/`schedule` via
 * existing, unmodified pure functions (`allocationFor`, `memberDuesFor`,
 * `allocateEqually`) — nothing is stored or computed newly for this screen.
 */
export function GroupLoanAllocationSection({ fund, loan, onPropose }: GroupLoanAllocationSectionProps) {
  const { theme } = useTheme();
  const { settings } = useSettings();
  const currency = useDisplayCurrency();
  const now = todayDateKey().slice(0, 7);
  const muted = { color: theme.colors.mutedForeground };

  const current = useMemo(() => allocationFor(loan, now), [loan, now]);
  const currentDues = useMemo(() => memberDuesFor(loan, now), [loan, now]);
  const principalShare = useMemo(
    () => (current ? allocateEqually(loan.interestBearingPrincipal, current.memberIds) : null),
    [current, loan.interestBearingPrincipal]
  );
  const future = useMemo(() => loan.allocations.filter((a) => a.effectivePeriod > now).sort((a, b) => (a.effectivePeriod < b.effectivePeriod ? -1 : 1)), [loan.allocations, now]);
  // Every earlier allocation this one superseded — kept for the audit trail
  // (requirement 6: preserve all historical allocations), shown separately
  // from "Current" and "Scheduled" rather than restated as if still active.
  const earlier = useMemo(
    () => loan.allocations.filter((a) => a.effectivePeriod <= now && a !== current).sort((a, b) => (a.effectivePeriod < b.effectivePeriod ? 1 : -1)),
    [loan.allocations, now, current]
  );

  const memberName = useMemo(() => {
    const names = new Map(fund.members.map((m) => [m.id, m.name]));
    return (id: string) => names.get(id) ?? "Removed member";
  }, [fund.members]);

  return (
    <Section title="Member allocations" subtitle="Who shares this loan, and any approved future change">
      <View style={{ gap: theme.space.md }}>
        <View style={{ gap: 6 }}>
          <Text style={[styles.groupTitle, { color: theme.colors.foreground }]}>Current</Text>
          {!current ? (
            <Text style={muted}>No allocation is in force yet.</Text>
          ) : (
            <View>
              {current.memberIds.map((id, i) => (
                <View key={id} style={[styles.row, i < current.memberIds.length - 1 && { borderBottomWidth: StyleSheet.hairlineWidth, borderColor: theme.colors.border }]}>
                  <View style={styles.flex}>
                    <Text style={[styles.name, { color: theme.colors.foreground }]}>{memberName(id)}</Text>
                    <Text style={[styles.detail, muted]}>Equal share of principal · {formatMonthLabel(now, settings.dateFormat)} installment</Text>
                  </View>
                  <View style={{ alignItems: "flex-end", gap: 2 }}>
                    {principalShare?.ok ? <FinancialAmount value={principalShare.dues[id]} currency={currency} size="sm" weight="semibold" /> : null}
                    {currentDues?.dues[id] !== undefined ? <FinancialAmount value={currentDues.dues[id]} currency={currency} size="sm" tone="muted" /> : null}
                  </View>
                </View>
              ))}
            </View>
          )}
        </View>

        {future.length > 0 ? (
          <View style={{ gap: 6 }}>
            <Text style={[styles.groupTitle, { color: theme.colors.foreground }]}>Scheduled for later</Text>
            {future.map((allocation) => (
              <View key={`${allocation.effectivePeriod}-${allocation.approvedAtMs}`} style={[styles.scheduledCard, { borderColor: theme.colors.border }]}>
                <Text style={[styles.name, { color: theme.colors.foreground }]}>From {formatMonthLabel(allocation.effectivePeriod, settings.dateFormat, { long: true })}</Text>
                <Text style={[styles.detail, muted]}>{allocation.memberIds.map(memberName).join(", ")}</Text>
                <Text style={[styles.detail, muted]}>
                  Approved {formatDisplayDate(new Date(allocation.approvedAtMs), settings.dateFormat)}
                  {allocation.note ? ` · ${allocation.note}` : ""}
                </Text>
              </View>
            ))}
          </View>
        ) : null}

        {earlier.length > 0 ? (
          <View style={{ gap: 6 }}>
            <Text style={[styles.groupTitle, { color: theme.colors.foreground }]}>Earlier</Text>
            {earlier.map((allocation) => (
              <View key={`${allocation.effectivePeriod}-${allocation.approvedAtMs}`} style={{ paddingVertical: 4 }}>
                <Text style={[styles.detail, muted]}>
                  From {formatMonthLabel(allocation.effectivePeriod, settings.dateFormat, { long: true })}: {allocation.memberIds.map(memberName).join(", ")}
                </Text>
              </View>
            ))}
          </View>
        ) : null}

        {loan.status === "active" ? (
          <Button variant="secondary" onPress={onPropose}>
            Propose an allocation change
          </Button>
        ) : null}
      </View>
    </Section>
  );
}

const styles = StyleSheet.create({
  groupTitle: { fontSize: 13, fontWeight: "700" },
  row: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 8 },
  flex: { flex: 1 },
  name: { fontSize: 14, fontWeight: "600" },
  detail: { fontSize: 12, marginTop: 2 },
  scheduledCard: { gap: 2, padding: 10, borderWidth: 1, borderRadius: 12, borderCurve: "continuous" },
});
