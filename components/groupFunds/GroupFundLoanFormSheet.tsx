import { useEffect, useMemo, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { ChevronLeft, ChevronRight } from "lucide-react-native";

import { CurrencyPrefix } from "@/components/common/CurrencyPrefix";
import { Modal } from "@/components/common/Modal";
import { SheetActions } from "@/components/common/SheetActions";
import { FinancialAmount } from "@/components/dashboard/FinancialAmount";
import { Button } from "@/components/ui/Button";
import { Chip } from "@/components/ui/Chip";
import { Input } from "@/components/ui/Input";
import { useDisplayCurrency } from "@/hooks/useDisplayCurrency";
import { useGhostMoney } from "@/hooks/useGhostMoney";
import { useSettings } from "@/providers/SettingsProvider";
import type { GroupFund } from "@/shared/types/groupFund";
import { GROUP_LOAN_LIMITS, type GroupLoanMode } from "@/shared/types/groupFundLoan";
import { formatMonthLabel } from "@/shared/utils/dateDisplay";
import { shiftMonthKey, todayDateKey } from "@/shared/utils/dates";
import { memberOwesIn, validateFundName } from "@/shared/utils/groupFundModel";
import { groupFundIssueMessage } from "@/shared/utils/groupFundMessages";
import type { CreateGroupLoanInput } from "@/shared/utils/groupFundWrites";
import { projectGroupLoan, solveGroupLoanTenure } from "@/shared/utils/groupLoanMath";
import { toast } from "@/lib/toast";
import { useTheme } from "@/theme/ThemeProvider";

export type GroupFundLoanFormSheetProps = {
  visible: boolean;
  fund: GroupFund;
  /** Minted once per open (`actions.newLoanId()`), reused if the sheet stays open across a failed submit. */
  newLoanId: () => string;
  onClose: () => void;
  onSubmit: (input: CreateGroupLoanInput) => Promise<boolean>;
};

const currentPeriod = () => todayDateKey().slice(0, 7);

/**
 * Group Loan Phase 4D: set up a loan on a fund that doesn't already have one
 * active (`buildCreateGroupLoan` itself refuses a second one —
 * `loan_active_exists` — this sheet is never shown for that case, see
 * `[id]/index.tsx`). Every number shown here — the EMI, the schedule, every
 * validation — comes from `projectGroupLoan` (the same pure util the backend
 * itself runs at save time); nothing is computed again in this component.
 */
export function GroupFundLoanFormSheet({ visible, fund, newLoanId, onClose, onSubmit }: GroupFundLoanFormSheetProps) {
  const { theme } = useTheme();
  const { settings } = useSettings();
  const currency = useDisplayCurrency();
  const money = useGhostMoney(currency);

  const [loanId, setLoanId] = useState("");
  const [name, setName] = useState("");
  const [mode, setMode] = useState<GroupLoanMode>("total");
  const [groupPrincipal, setGroupPrincipal] = useState("");
  const [principalPerMember, setPrincipalPerMember] = useState("");
  const [interestBearingPrincipal, setInterestBearingPrincipal] = useState("");
  const [annualRatePct, setAnnualRatePct] = useState("");
  // Two ways to arrive at the same thing `projectGroupLoan` ultimately needs
  // — a whole number of months. "months": the organiser already knows the
  // tenure (the original flow). "installment": the organiser instead knows
  // the fixed amount the group will actually pay each month (e.g. every
  // member's known contribution added up) and wants the tenure worked out
  // for them — `solveGroupLoanTenure` does that, then everything downstream
  // (the preview, the submitted `CreateGroupLoanInput`) is unchanged.
  const [tenureMode, setTenureMode] = useState<"months" | "installment">("months");
  const [tenureMonths, setTenureMonths] = useState("");
  const [targetInstallment, setTargetInstallment] = useState("");
  const [firstPeriod, setFirstPeriod] = useState(currentPeriod());
  const [participantIds, setParticipantIds] = useState<Set<string>>(new Set());
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  // Existing Group Fund data only (SPENDLY-678): a loan's participants are a
  // subset of this fund's own members, filtered the same way the backend
  // itself filters them (`memberOwesIn`, SPENDLY-688) — never a new list.
  const eligibleMembers = useMemo(() => fund.members.filter((m) => memberOwesIn(m, firstPeriod)), [fund.members, firstPeriod]);

  useEffect(() => {
    if (!visible) return;
    setLoanId(newLoanId());
    setName("");
    setMode("total");
    setGroupPrincipal("");
    setPrincipalPerMember("");
    setInterestBearingPrincipal("");
    setAnnualRatePct("");
    setTenureMode("months");
    setTenureMonths("");
    setTargetInstallment("");
    setFirstPeriod(currentPeriod());
    setNote("");
    // Default to everyone currently eligible; the organiser can deselect.
    setParticipantIds(new Set(fund.members.filter((m) => memberOwesIn(m, currentPeriod())).map((m) => m.id)));
    // Reset only when the sheet opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  // A member who stops being eligible for the chosen first period (e.g. the
  // date moved earlier than they joined) is dropped from the selection, not
  // silently kept.
  useEffect(() => {
    setParticipantIds((prev) => new Set([...prev].filter((id) => eligibleMembers.some((m) => m.id === id))));
  }, [eligibleMembers]);

  const toggleParticipant = (id: string) =>
    setParticipantIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const parsedRate = annualRatePct.trim() ? Number(annualRatePct) : NaN;
  const parsedGroupPrincipal = groupPrincipal.trim() ? Number(groupPrincipal) : NaN;
  const parsedPerMember = principalPerMember.trim() ? Number(principalPerMember) : NaN;
  const parsedInterestBearing = interestBearingPrincipal.trim() ? Number(interestBearingPrincipal) : NaN;
  const parsedTargetInstallment = targetInstallment.trim() ? Number(targetInstallment) : NaN;

  // Only computed in "installment" mode — working out the tenure from a
  // fixed monthly payment the group has already agreed to, rather than the
  // other way around. `solveGroupLoanTenure` is the only new calculation
  // this adds; everything after it (the preview, the submitted terms) is
  // the exact same `tenureMonths`-based flow as the original "months" mode.
  const solvedTenure = useMemo(
    () =>
      tenureMode === "installment"
        ? solveGroupLoanTenure({ principal: parsedInterestBearing, annualRatePct: parsedRate, installment: parsedTargetInstallment })
        : null,
    [tenureMode, parsedInterestBearing, parsedRate, parsedTargetInstallment]
  );
  const parsedTenure =
    tenureMode === "months" ? (tenureMonths.trim() ? Number(tenureMonths) : NaN) : solvedTenure?.ok ? solvedTenure.tenureMonths : NaN;

  // The live preview: the exact same pure projection `buildCreateGroupLoan`
  // runs at save time (shared/utils/groupLoanMath.ts), called with the
  // draft's current values. Its own validation doubles as this form's
  // pre-submit check — no separate rule is written here.
  const preview = useMemo(
    () =>
      projectGroupLoan({
        mode,
        groupPrincipal: mode === "total" ? parsedGroupPrincipal : undefined,
        principalPerMember: mode === "per_member" ? parsedPerMember : undefined,
        interestBearingPrincipal: parsedInterestBearing,
        participantCount: participantIds.size,
        annualRatePct: parsedRate,
        tenureMonths: parsedTenure,
        firstPeriod,
      }),
    [mode, parsedGroupPrincipal, parsedPerMember, parsedInterestBearing, participantIds.size, parsedRate, parsedTenure, firstPeriod]
  );

  const nameIssues = validateFundName(name);
  const principalEntered = mode === "total" ? groupPrincipal.trim() !== "" : principalPerMember.trim() !== "";
  const canSubmit = nameIssues.length === 0 && participantIds.size > 0 && principalEntered;

  const submit = async () => {
    if (nameIssues.length > 0) {
      toast.error(groupFundIssueMessage(nameIssues));
      return;
    }
    if (participantIds.size === 0) {
      toast.error("Select at least one participant.");
      return;
    }
    if (tenureMode === "installment" && solvedTenure && !solvedTenure.ok) {
      toast.error(groupFundIssueMessage(solvedTenure.issues));
      return;
    }
    if (!preview.ok) {
      toast.error(groupFundIssueMessage(preview.issues));
      return;
    }
    setBusy(true);
    try {
      const input: CreateGroupLoanInput = {
        loanId,
        name,
        mode,
        ...(mode === "total" ? { groupPrincipal: parsedGroupPrincipal } : { principalPerMember: parsedPerMember }),
        interestBearingPrincipal: parsedInterestBearing,
        annualRatePct: parsedRate,
        tenureMonths: parsedTenure,
        firstPeriod,
        memberIds: [...participantIds],
        note: note.trim() || undefined,
      };
      const ok = await onSubmit(input);
      if (ok) onClose();
    } finally {
      setBusy(false);
    }
  };

  const label = [styles.label, { color: theme.colors.foreground }];
  const helper = [styles.helper, { color: theme.colors.mutedForeground }];
  const muted = { color: theme.colors.mutedForeground };

  const monthStepper = (value: string, onChange: (next: string) => void) => (
    <View style={styles.monthRow}>
      <Button variant="ghost" size="icon" onPress={() => onChange(shiftMonthKey(value, -1))} accessibilityLabel="Previous month">
        <ChevronLeft size={16} color={theme.colors.foreground} />
      </Button>
      <Text style={[styles.monthText, { color: theme.colors.foreground }]}>{formatMonthLabel(value, settings.dateFormat, { long: true })}</Text>
      <Button variant="ghost" size="icon" onPress={() => onChange(shiftMonthKey(value, 1))} accessibilityLabel="Next month">
        <ChevronRight size={16} color={theme.colors.foreground} />
      </Button>
    </View>
  );

  const PREVIEW_ROW_LIMIT = 6;

  return (
    <Modal
      density="compact"
      isOpen={visible}
      onClose={onClose}
      title="Set up a loan"
      footer={
        <SheetActions
          secondary={{ label: "Cancel", onPress: onClose }}
          primary={{ label: "Create loan", onPress: submit, disabled: busy || !canSubmit || !preview.ok, loading: busy }}
        />
      }
    >
      <View style={styles.body}>
        <View style={styles.group}>
          <Text style={label}>Loan name *</Text>
          <Input value={name} onChangeText={setName} placeholder="e.g. SBI loan" accessibilityLabel="Loan name" />
        </View>

        <View style={styles.group}>
          <Text style={label}>How is the principal set?</Text>
          <View style={styles.chips}>
            <Chip label="Total for the group" selected={mode === "total"} onPress={() => setMode("total")} />
            <Chip label="Per member" selected={mode === "per_member"} onPress={() => setMode("per_member")} />
          </View>
        </View>

        <View style={styles.group}>
          <Text style={label}>{mode === "total" ? "Sanctioned principal (group)" : "Sanctioned principal (per member)"} *</Text>
          <Input
            leadingIcon={<CurrencyPrefix />}
            value={mode === "total" ? groupPrincipal : principalPerMember}
            onChangeText={mode === "total" ? setGroupPrincipal : setPrincipalPerMember}
            placeholder="0.00"
            keyboardType="decimal-pad"
            accessibilityLabel="Sanctioned principal"
          />
        </View>

        <View style={styles.group}>
          <Text style={label}>Interest-bearing principal *</Text>
          <Input
            leadingIcon={<CurrencyPrefix />}
            value={interestBearingPrincipal}
            onChangeText={setInterestBearingPrincipal}
            placeholder="0.00"
            keyboardType="decimal-pad"
            accessibilityLabel="Interest-bearing principal"
          />
          <Text style={helper}>What the bank actually charges interest on. Not assumed equal to the sanctioned amount.</Text>
        </View>

        <View style={styles.group}>
          <Text style={label}>Annual interest rate (%) *</Text>
          <Input value={annualRatePct} onChangeText={setAnnualRatePct} placeholder="0–36" keyboardType="decimal-pad" accessibilityLabel="Annual interest rate" />
        </View>

        <View style={styles.group}>
          <Text style={label}>How is tenure set?</Text>
          <View style={styles.chips}>
            <Chip label="Fixed number of months" selected={tenureMode === "months"} onPress={() => setTenureMode("months")} />
            <Chip label="Fixed monthly installment" selected={tenureMode === "installment"} onPress={() => setTenureMode("installment")} />
          </View>
        </View>

        {tenureMode === "months" ? (
          <View style={styles.group}>
            <Text style={label}>Tenure (months) *</Text>
            <Input value={tenureMonths} onChangeText={setTenureMonths} placeholder="1–120" keyboardType="number-pad" accessibilityLabel="Tenure in months" />
          </View>
        ) : (
          <View style={styles.group}>
            <Text style={label}>Monthly installment (group total) *</Text>
            <Input
              leadingIcon={<CurrencyPrefix />}
              value={targetInstallment}
              onChangeText={setTargetInstallment}
              placeholder="e.g. 42000"
              keyboardType="decimal-pad"
              accessibilityLabel="Monthly installment"
            />
            <Text style={helper}>
              What the group will actually pay in, added up across every member — e.g. 7 members × ₹6,000 each = ₹42,000. The tenure below is worked
              out from this, the principal and the rate; it isn't entered directly.
            </Text>
            {solvedTenure?.ok ? (
              <Text style={[label, { color: theme.colors.primary }]}>≈ {solvedTenure.tenureMonths} months</Text>
            ) : targetInstallment.trim() ? (
              <Text style={[helper, { color: theme.colors.destructive }]}>
                {solvedTenure && !solvedTenure.ok ? groupFundIssueMessage(solvedTenure.issues) : "Enter the principal and rate above to see the tenure."}
              </Text>
            ) : null}
          </View>
        )}

        <View style={styles.group}>
          <Text style={label}>First installment month</Text>
          {monthStepper(firstPeriod, setFirstPeriod)}
        </View>

        <View style={styles.group}>
          <Text style={label}>Participants *</Text>
          <Text style={helper}>From this fund's own members. The sanctioned principal is shared across whoever you select here.</Text>
          {eligibleMembers.length === 0 ? (
            <Text style={muted}>No member of this fund owes in {formatMonthLabel(firstPeriod, settings.dateFormat, { long: true })}.</Text>
          ) : (
            <View style={styles.chips}>
              {eligibleMembers.map((m) => (
                <Chip key={m.id} label={m.name} selected={participantIds.has(m.id)} onPress={() => toggleParticipant(m.id)} accessibilityLabel={m.name} />
              ))}
            </View>
          )}
        </View>

        <View style={styles.group}>
          <Text style={label}>Note (optional)</Text>
          <Input value={note} onChangeText={setNote} placeholder="e.g. Approved 12 Jan" accessibilityLabel="Note" />
        </View>

        <View style={[styles.previewCard, { borderColor: theme.colors.border }]}>
          <Text style={label}>Preview</Text>
          {preview.ok ? (
            <>
              <View style={styles.stats}>
                <View style={styles.stat}>
                  <Text style={helper}>Monthly installment</Text>
                  <FinancialAmount value={preview.projection.installment} currency={currency} size="md" weight="bold" />
                </View>
                <View style={styles.stat}>
                  <Text style={helper}>Total interest</Text>
                  <FinancialAmount value={preview.projection.totalInterest} currency={currency} size="md" weight="semibold" />
                </View>
                <View style={styles.stat}>
                  <Text style={helper}>Total payment</Text>
                  <FinancialAmount value={preview.projection.totalPayment} currency={currency} size="md" weight="semibold" />
                </View>
              </View>
              <Text style={[helper, { marginTop: 8 }]}>Projected schedule — never evidence of an actual payment</Text>
              {preview.projection.rows.slice(0, PREVIEW_ROW_LIMIT).map((row) => (
                <View key={row.installment} style={[styles.scheduleRow, { borderColor: theme.colors.border }]}>
                  <Text style={[styles.scheduleCell, { color: theme.colors.foreground }]}>
                    #{row.installment} · {formatMonthLabel(row.period, settings.dateFormat)}
                  </Text>
                  <Text style={[styles.scheduleCell, muted]}>{money(row.interest)} interest</Text>
                  <Text style={[styles.scheduleCell, { color: theme.colors.foreground }]}>{money(row.payment)}</Text>
                </View>
              ))}
              {preview.projection.rows.length > PREVIEW_ROW_LIMIT ? (
                <Text style={[helper, { marginTop: 4 }]}>+{preview.projection.rows.length - PREVIEW_ROW_LIMIT} more installments</Text>
              ) : null}
            </>
          ) : (
            <Text style={muted}>Fill in the terms above to see the installment and schedule.</Text>
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  body: { gap: 16, paddingBottom: 8 },
  group: { gap: 8 },
  row2: { flexDirection: "row", gap: 12 },
  flex: { flex: 1 },
  label: { fontSize: 12, fontWeight: "700" },
  helper: { fontSize: 11 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  monthRow: { flexDirection: "row", alignItems: "center", gap: 4 },
  monthText: { fontSize: 13, fontWeight: "600", minWidth: 150, textAlign: "center" },
  previewCard: { gap: 8, padding: 12, borderWidth: 1, borderRadius: 12, borderCurve: "continuous" },
  stats: { flexDirection: "row", flexWrap: "wrap", gap: 16 },
  stat: { gap: 2 },
  scheduleRow: { flexDirection: "row", justifyContent: "space-between", gap: 8, paddingVertical: 6, borderBottomWidth: StyleSheet.hairlineWidth },
  scheduleCell: { fontSize: 12 },
});
