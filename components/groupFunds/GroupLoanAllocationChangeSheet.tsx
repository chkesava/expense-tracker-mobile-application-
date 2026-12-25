import { useEffect, useMemo, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { ChevronLeft, ChevronRight } from "lucide-react-native";

import { CurrencyPrefix } from "@/components/common/CurrencyPrefix";
import { Modal } from "@/components/common/Modal";
import { SheetActions } from "@/components/common/SheetActions";
import { Button } from "@/components/ui/Button";
import { Chip } from "@/components/ui/Chip";
import { Input } from "@/components/ui/Input";
import { useDisplayCurrency } from "@/hooks/useDisplayCurrency";
import { useGhostMoney } from "@/hooks/useGhostMoney";
import { appDialog } from "@/lib/appDialog";
import { toast } from "@/lib/toast";
import { useAuth } from "@/providers/AuthProvider";
import { useSettings } from "@/providers/SettingsProvider";
import type { GroupFund } from "@/shared/types/groupFund";
import type { GroupLoan } from "@/shared/types/groupFundLoan";
import { formatMonthLabel } from "@/shared/utils/dateDisplay";
import { shiftMonthKey, todayDateKey } from "@/shared/utils/dates";
import { groupFundIssueMessage } from "@/shared/utils/groupFundMessages";
import { memberOwesIn, parseGroupFundAmount } from "@/shared/utils/groupFundModel";
import type { LoanAllocationChangeInput } from "@/shared/utils/groupFundWrites";
import { allocationFor, appendGroupLoanAllocation, memberDuesFor } from "@/shared/utils/groupLoanMath";
import { useTheme } from "@/theme/ThemeProvider";

export type GroupLoanAllocationChangeSheetProps = {
  visible: boolean;
  fund: GroupFund;
  loan: GroupLoan;
  newEventId: () => string;
  onClose: () => void;
  onSubmit: (eventId: string, input: LoanAllocationChangeInput) => Promise<boolean>;
};

const currentPeriod = () => todayDateKey().slice(0, 7);

/**
 * Group Loan Phase 4I: propose who shares this loan from a future month on.
 * Every validation here is the exact same pure call `buildLoanAllocationChange`
 * itself makes (`appendGroupLoanAllocation` — not a re-implementation), run
 * client-side first so the organiser sees the same refusal before a round
 * trip. The "equal allocation" convention isn't a form field: this model has
 * no per-member principal amount at all (confirmed before this phase was
 * implemented — see docs/GROUP_LOAN_PHASE_4I.md) — an allocation only ever
 * says *who* splits the installment equally, which is exactly what
 * `allocateEqually`/`memberDuesFor` already compute, unchanged.
 *
 * Explicit approval (requirement 4) is a real confirmation step, not a
 * checkbox defaulted to checked: pressing "Review change" only shows a
 * summary dialog; `input.approved` is set to `true` only inside that
 * dialog's own "Approve and save" button.
 */
export function GroupLoanAllocationChangeSheet({ visible, fund, loan, newEventId, onClose, onSubmit }: GroupLoanAllocationChangeSheetProps) {
  const { theme } = useTheme();
  const { settings } = useSettings();
  const { user } = useAuth();
  const currency = useDisplayCurrency();
  const money = useGhostMoney(currency);

  const latestEffectivePeriod = useMemo(
    () => loan.allocations.reduce((max, a) => (a.effectivePeriod > max ? a.effectivePeriod : max), ""),
    [loan.allocations]
  );
  const minPeriod = useMemo(() => {
    const now = currentPeriod();
    if (!latestEffectivePeriod) return loan.firstPeriod;
    return shiftMonthKey(latestEffectivePeriod, 1) > now ? shiftMonthKey(latestEffectivePeriod, 1) : now;
  }, [latestEffectivePeriod, loan.firstPeriod]);
  const lastSchedulePeriod = loan.schedule[loan.schedule.length - 1]?.period;

  const [effectivePeriod, setEffectivePeriod] = useState(minPeriod);
  const [memberIds, setMemberIds] = useState<Set<string>>(new Set());
  const [savings, setSavings] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const eventIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    eventIdRef.current = null;
    setEffectivePeriod(minPeriod);
    // Preserve the existing convention by default (requirement 10): starts as
    // whoever the current allocation already has, not an empty picker.
    const current = allocationFor(loan, currentPeriod());
    setMemberIds(new Set(current?.memberIds ?? []));
    setSavings(current?.savingsPerMember !== undefined ? String(current.savingsPerMember) : "");
    setNote("");
    // Reset only when the sheet opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const eligibleMembers = useMemo(() => fund.members.filter((m) => memberOwesIn(m, effectivePeriod)), [fund.members, effectivePeriod]);
  useEffect(() => {
    setMemberIds((prev) => new Set([...prev].filter((id) => eligibleMembers.some((m) => m.id === id))));
  }, [eligibleMembers]);

  const toggleMember = (id: string) =>
    setMemberIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  // Preview only — the same pure split the frozen schedule already uses, not
  // a new calculation: what each selected member would owe in `effectivePeriod`
  // if this change were in force then.
  const preview = useMemo(() => {
    const draftLoan: GroupLoan = { ...loan, allocations: [...loan.allocations, { effectivePeriod, memberIds: [...memberIds], approvedAtMs: Date.now(), approvedBy: user?.uid ?? "" }] };
    return memberDuesFor(draftLoan, effectivePeriod);
  }, [loan, effectivePeriod, memberIds, user?.uid]);

  const label = [styles.label, { color: theme.colors.foreground }];
  const helper = [styles.helper, { color: theme.colors.mutedForeground }];
  const muted = { color: theme.colors.mutedForeground };
  const ready = memberIds.size > 0;

  const review = () => {
    if (!user?.uid) return;
    const savingsValue = savings.trim() ? parseGroupFundAmount(savings) : undefined;
    const draft = {
      effectivePeriod,
      memberIds: [...memberIds],
      savingsPerMember: savingsValue,
      approvedAtMs: Date.now(),
      approvedBy: user.uid,
      note: note.trim() || undefined,
    };
    // The exact same pure function `buildLoanAllocationChange` calls
    // internally — not a parallel check. A loan with zero prior allocations
    // (shouldn't happen via this UI; createLoan always writes the first one)
    // is still handled correctly by this same call.
    const result = appendGroupLoanAllocation(loan, draft, currentPeriod());
    if (!result.ok) {
      toast.error(groupFundIssueMessage([...new Set(result.issues)]));
      return;
    }
    const names = eligibleMembers.filter((m) => memberIds.has(m.id)).map((m) => m.name);
    appDialog.show({
      title: "Approve this allocation change?",
      message: `From ${formatMonthLabel(effectivePeriod, settings.dateFormat, { long: true })}, this loan will be shared equally by: ${names.join(", ")}. Every month before this keeps its own existing allocation — nothing earlier changes.`,
      buttons: [
        { text: "Not yet", style: "cancel" },
        {
          text: "Approve and save",
          onPress: () => void submit({ ...draft, approved: true }),
        },
      ],
    });
  };

  const submit = async (input: LoanAllocationChangeInput) => {
    eventIdRef.current ??= newEventId();
    setBusy(true);
    try {
      const ok = await onSubmit(eventIdRef.current, input);
      if (ok) onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      density="compact"
      isOpen={visible}
      onClose={onClose}
      title="Propose an allocation change"
      footer={<SheetActions secondary={{ label: "Cancel", onPress: onClose }} primary={{ label: "Review change", onPress: review, disabled: busy || !ready, loading: busy }} />}
    >
      <View style={styles.body}>
        <Text style={helper}>Takes effect from a future month on. Every earlier month keeps the allocation it already had.</Text>

        <View style={styles.group}>
          <Text style={label}>Effective from</Text>
          <View style={styles.monthRow}>
            <Button
              variant="ghost"
              size="icon"
              onPress={() => setEffectivePeriod((p) => shiftMonthKey(p, -1))}
              disabled={effectivePeriod <= minPeriod}
              accessibilityLabel="Previous month"
            >
              <ChevronLeft size={16} color={theme.colors.foreground} />
            </Button>
            <Text style={[styles.monthText, { color: theme.colors.foreground }]}>{formatMonthLabel(effectivePeriod, settings.dateFormat, { long: true })}</Text>
            <Button
              variant="ghost"
              size="icon"
              onPress={() => setEffectivePeriod((p) => shiftMonthKey(p, 1))}
              disabled={Boolean(lastSchedulePeriod) && effectivePeriod >= lastSchedulePeriod!}
              accessibilityLabel="Next month"
            >
              <ChevronRight size={16} color={theme.colors.foreground} />
            </Button>
          </View>
        </View>

        <View style={styles.group}>
          <Text style={label}>Who shares the loan *</Text>
          <Text style={helper}>Everyone selected splits each installment equally from this month on.</Text>
          {eligibleMembers.length === 0 ? (
            <Text style={muted}>No member of this fund owes in {formatMonthLabel(effectivePeriod, settings.dateFormat, { long: true })}.</Text>
          ) : (
            <View style={styles.chips}>
              {eligibleMembers.map((m) => (
                <Chip key={m.id} label={m.name} selected={memberIds.has(m.id)} onPress={() => toggleMember(m.id)} accessibilityLabel={m.name} />
              ))}
            </View>
          )}
        </View>

        {loan.savingsPurposeId ? (
          <View style={styles.group}>
            <Text style={label}>Savings per member (optional)</Text>
            <Input leadingIcon={<CurrencyPrefix />} value={savings} onChangeText={setSavings} placeholder="0.00" keyboardType="decimal-pad" accessibilityLabel="Savings per member" />
          </View>
        ) : null}

        <View style={styles.group}>
          <Text style={label}>Note (optional)</Text>
          <Input value={note} onChangeText={setNote} placeholder="Why this change" accessibilityLabel="Note" />
        </View>

        {preview?.row ? (
          <View style={[styles.previewCard, { borderColor: theme.colors.border }]}>
            <Text style={label}>Preview for {formatMonthLabel(effectivePeriod, settings.dateFormat, { long: true })}</Text>
            <Text style={helper}>
              Installment {money(preview.row.payment)} split {memberIds.size} way{memberIds.size === 1 ? "" : "s"} — about {money(preview.row.payment / Math.max(1, memberIds.size))} each.
            </Text>
          </View>
        ) : null}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  body: { gap: 16, paddingBottom: 8 },
  group: { gap: 8 },
  label: { fontSize: 12, fontWeight: "700" },
  helper: { fontSize: 11 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  monthRow: { flexDirection: "row", alignItems: "center", gap: 4 },
  monthText: { fontSize: 13, fontWeight: "600", minWidth: 150, textAlign: "center" },
  previewCard: { gap: 4, padding: 12, borderWidth: 1, borderRadius: 12, borderCurve: "continuous" },
});
