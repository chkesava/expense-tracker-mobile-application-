import { useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import { CurrencyPrefix } from "@/components/common/CurrencyPrefix";
import { DateField } from "@/components/common/DateField";
import { Modal } from "@/components/common/Modal";
import { SheetActions } from "@/components/common/SheetActions";
import { Input } from "@/components/ui/Input";
import { useDisplayCurrency } from "@/hooks/useDisplayCurrency";
import { GROUP_FUND_LIMITS } from "@/shared/types/groupFund";
import type { GroupLoan } from "@/shared/types/groupFundLoan";
import { todayDateKey } from "@/shared/utils/dates";
import { groupFundIssueMessage } from "@/shared/utils/groupFundMessages";
import { parseGroupFundAmount, validateDate, validateGroupFundAmount, validateOptionalText, type GroupFundIssue } from "@/shared/utils/groupFundModel";
import type { LoanDisbursementInput } from "@/shared/utils/groupFundWrites";
import { toast } from "@/lib/toast";
import { useTheme } from "@/theme/ThemeProvider";

export type GroupLoanDisbursementSheetProps = {
  visible: boolean;
  loan: GroupLoan;
  newEventId: () => string;
  onClose: () => void;
  onSubmit: (eventId: string, input: LoanDisbursementInput) => Promise<boolean>;
};

/**
 * Group Loan Phase 4H: records the bank's actual disbursement — once per
 * loan (`buildLoanDisbursement`'s own R1 invariant, unmodified; confirmed by
 * inspection before this phase started that no builder allows a second one —
 * see docs/GROUP_LOAN_PHASE_4H.md for the finding and the approved scope
 * this sheet was built to). **Accountless by design**: no account field here
 * at all, matching the builder's own Phase 3A.2 correction (a disbursement
 * is never proof the money reached one of the organiser's own tracked
 * accounts, so it writes no account entry, moves no personal balance, and is
 * never classified as income).
 *
 * Every validation here reuses the same pure checks the builder itself calls
 * (`validateGroupFundAmount`, `validateDate`, `validateOptionalText`) plus
 * the same `exceeds_principal`/`loan_already_disbursed` bound checks the
 * builder already enforces — nothing recalculated, just caught earlier.
 */
export function GroupLoanDisbursementSheet({ visible, loan, newEventId, onClose, onSubmit }: GroupLoanDisbursementSheetProps) {
  const { theme } = useTheme();
  const currency = useDisplayCurrency();

  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(todayDateKey());
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const eventIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    eventIdRef.current = null;
    setAmount("");
    setDate(todayDateKey());
    setReference("");
    setNote("");
  }, [visible]);

  const label = [styles.label, { color: theme.colors.foreground }];
  const helper = [styles.helper, { color: theme.colors.mutedForeground }];
  const ready = Boolean(amount.trim()) && Boolean(date);

  const submit = async () => {
    const amountValue = parseGroupFundAmount(amount);
    const issues: GroupFundIssue[] = [
      ...validateGroupFundAmount(amountValue),
      ...validateDate(date),
      ...validateOptionalText(reference, GROUP_FUND_LIMITS.referenceMax, "reference_too_long"),
      ...validateOptionalText(note, GROUP_FUND_LIMITS.noteMax, "note_too_long"),
    ];
    // Same bound `buildLoanDisbursement` itself enforces (`exceeds_principal`,
    // `loan_already_disbursed`) — a plain comparison against already-known
    // numbers, not a recalculation; the builder remains authoritative either way.
    if (issues.length === 0 && amountValue > loan.sanctionedPrincipal) issues.push("exceeds_principal");
    if (issues.length === 0 && (loan.totals.disbursedPrincipal ?? 0) > 0) issues.push("loan_already_disbursed");
    if (issues.length > 0) {
      toast.error(groupFundIssueMessage([...new Set(issues)]));
      return;
    }
    eventIdRef.current ??= newEventId();
    setBusy(true);
    try {
      const ok = await onSubmit(eventIdRef.current, {
        amount: amountValue,
        date,
        reference: reference.trim() || undefined,
        note: note.trim() || undefined,
      });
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
      title="Record bank disbursement"
      footer={
        <SheetActions
          secondary={{ label: "Cancel", onPress: onClose }}
          primary={{ label: "Record disbursement", onPress: submit, disabled: busy || !ready, loading: busy }}
        />
      }
    >
      <View style={styles.body}>
        <Text style={helper}>
          What the bank actually paid out — may be less than the sanctioned amount. No account is credited and this is never counted as income.
        </Text>

        <View style={styles.group}>
          <Text style={label}>Amount received ({currency}) *</Text>
          <Input leadingIcon={<CurrencyPrefix />} value={amount} onChangeText={setAmount} placeholder="e.g. 120000" keyboardType="decimal-pad" accessibilityLabel="Amount received" />
        </View>

        <View style={styles.group}>
          <Text style={label}>Date</Text>
          <DateField value={date} onChange={setDate} accessibilityLabel="Disbursement date" />
        </View>

        <View style={styles.group}>
          <Text style={label}>Bank reference (optional)</Text>
          <Input value={reference} onChangeText={setReference} placeholder="e.g. UTR or loan account no." accessibilityLabel="Bank reference" />
        </View>

        <View style={styles.group}>
          <Text style={label}>Note (optional)</Text>
          <Input value={note} onChangeText={setNote} placeholder="Anything to remember" accessibilityLabel="Note" />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  body: { gap: 16, paddingBottom: 8 },
  group: { gap: 8 },
  label: { fontSize: 12, fontWeight: "700" },
  helper: { fontSize: 11 },
});
