import { useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import { CurrencyPrefix } from "@/components/common/CurrencyPrefix";
import { DateField } from "@/components/common/DateField";
import { Modal } from "@/components/common/Modal";
import { SheetActions } from "@/components/common/SheetActions";
import { Chip } from "@/components/ui/Chip";
import { Input } from "@/components/ui/Input";
import { useDisplayCurrency } from "@/hooks/useDisplayCurrency";
import type { GroupLoanAdvanceOpResponse } from "@/services/groupFunds/groupLoanAdvanceRemote";
import type { GroupFund, GroupFundEvent } from "@/shared/types/groupFund";
import type { GroupLoan } from "@/shared/types/groupFundLoan";
import { todayDateKey } from "@/shared/utils/dates";
import { groupFundIssueMessage } from "@/shared/utils/groupFundMessages";
import { parseGroupFundAmount, type GroupFundIssue } from "@/shared/utils/groupFundModel";
import type { LoanRepaymentInput } from "@/shared/utils/groupFundWrites";
import { validateGroupLoanRepayment } from "@/shared/utils/groupLoanMath";
import { roundMoney } from "@/shared/utils/money";
import { toast } from "@/lib/toast";
import { useTheme } from "@/theme/ThemeProvider";

export type GroupLoanRepaymentSheetMode = "record" | "correct";

export type GroupLoanRepaymentSheetProps = {
  visible: boolean;
  mode: GroupLoanRepaymentSheetMode;
  fund: GroupFund;
  loan: GroupLoan;
  accounts: { id: string; name: string }[];
  /** Required when `mode === "correct"` — the repayment being corrected. */
  target?: GroupFundEvent;
  newEventId: () => string;
  /** Group Loan Phase 4C — the ordinary outbox path. Never carries an advance. */
  recordLoanRepayment: (fundId: string, loanId: string, eventId: string, input: Omit<LoanRepaymentInput, "advance">) => Promise<boolean>;
  /** Group Loan Phase 3B.1-3B.3 — the trusted backend. Only path for an advance, and the only path for any correction. */
  repayWithAdvance: (fundId: string, loanId: string, eventId: string, input: LoanRepaymentInput, expectedLoanVersion?: number) => Promise<GroupLoanAdvanceOpResponse>;
  correctRepayment: (
    fundId: string,
    loanId: string,
    targetEventId: string,
    date: string,
    replacement: Omit<LoanRepaymentInput, "advance">,
    expectedLoanVersion?: number
  ) => Promise<GroupLoanAdvanceOpResponse>;
  onClose: () => void;
};

/**
 * Group Loan Phase 4G: records an actual bank repayment, or corrects one
 * already recorded. Every number here is entered by the organiser from the
 * bank's own statement — nothing is suggested from the projected schedule
 * (never "auto-fills" an installment), per the phase's own restriction
 * against assuming a repayment from the projection.
 *
 * Routing (decided here, not left to the caller, since it depends on this
 * form's own state):
 *   - `mode === "record"`, no advance entered → `recordLoanRepayment`
 *     (ordinary outbox write, works offline, Phase 4C).
 *   - `mode === "record"`, an advance entered   → `repayWithAdvance`
 *     (online-only trusted backend, Phase 3B.1-3B.3) — required, since an
 *     advance-carrying repayment fails the Firestore rule-evaluation budget
 *     on the ordinary path (Phase 3A.3's own finding).
 *   - `mode === "correct"` (any repayment, advance or not) → `correctRepayment`
 *     (trusted backend, unconditionally — Phase 3A.3 found the correction
 *     budget failure applies regardless of advance; there is no ordinary
 *     client-side correction path at all).
 */
export function GroupLoanRepaymentSheet({
  visible,
  mode,
  fund,
  loan,
  accounts,
  target,
  newEventId,
  recordLoanRepayment,
  repayWithAdvance,
  correctRepayment,
  onClose,
}: GroupLoanRepaymentSheetProps) {
  const { theme } = useTheme();
  const currency = useDisplayCurrency();

  const [amount, setAmount] = useState("");
  const [principalPart, setPrincipalPart] = useState("");
  const [interestPart, setInterestPart] = useState("");
  const [advance, setAdvance] = useState("");
  const [date, setDate] = useState(todayDateKey());
  const [accountId, setAccountId] = useState("");
  const [recipient, setRecipient] = useState("");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const eventIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    eventIdRef.current = null;
    const prefill = mode === "correct" ? target : undefined;
    setAmount(prefill ? String(prefill.amount) : "");
    setPrincipalPart(prefill?.principalPart !== undefined ? String(prefill.principalPart) : "");
    setInterestPart(prefill?.interestPart !== undefined ? String(prefill.interestPart) : "");
    setAdvance("");
    setDate(todayDateKey());
    setAccountId(prefill?.accountId ?? (accounts.length === 1 ? accounts[0].id : ""));
    setRecipient(prefill?.recipient ?? "");
    setReference(prefill?.reference ?? "");
    setNote("");
    // Reset only when the sheet opens or switches mode/target.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, mode, target?.id]);

  const label = [styles.label, { color: theme.colors.foreground }];
  const helper = [styles.helper, { color: theme.colors.mutedForeground }];

  const ready = Boolean(amount.trim()) && Boolean(principalPart.trim()) && Boolean(interestPart.trim()) && Boolean(accountId) && Boolean(date);

  const submit = async () => {
    const amountValue = parseGroupFundAmount(amount);
    const principalValue = parseGroupFundAmount(principalPart);
    const interestValue = parseGroupFundAmount(interestPart);
    // Phase 4G correction: the correction's own bound is
    // `loan.totals.outstanding + the original repayment's own principal`
    // (`buildLoanRepaymentCorrection`'s own doc comment and code,
    // re-inspected for this fix) — reversing the original adds its principal
    // back before the replacement is checked against what's then
    // outstanding. Reusing `roundMoney` (the same pure helper the builder
    // itself uses for this exact sum), not a re-derived formula: this is one
    // addition of two numbers already on screen, not new financial math.
    const outstandingBound =
      mode === "correct" ? roundMoney(loan.totals.outstanding + (target?.principalPart ?? 0)) : loan.totals.outstanding;
    const issues: GroupFundIssue[] = [
      ...validateGroupLoanRepayment({ amount: amountValue, principalPart: principalValue, interestPart: interestValue }, outstandingBound),
    ];
    // Phase 4G correction: `buildLoanRepaymentCorrection` itself refuses a
    // changed principal on a CLOSED loan (`loan_correction_invalid` —
    // changing it there would reopen or further misstate a loan that's
    // supposed to stay fully repaid and closed). No pure function
    // encapsulates this on its own (it's one inline guard inside the
    // builder, not exported); reproducing the same guard here is a plain
    // equality comparison of two already-known numbers, not a financial
    // calculation, so it's checked directly rather than left to a round
    // trip to the trusted backend.
    if (mode === "correct" && loan.status !== "active" && target && roundMoney(principalValue) !== roundMoney(target.principalPart ?? NaN)) {
      issues.push("loan_correction_invalid");
    }
    if (issues.length > 0) {
      toast.error(groupFundIssueMessage([...new Set(issues)]));
      return;
    }
    const advanceValue = advance.trim() ? parseGroupFundAmount(advance) : undefined;

    setBusy(true);
    try {
      if (mode === "correct") {
        if (!target) return; // required by this mode; nothing to correct without it
        const result = await correctRepayment(
          fund.id,
          loan.id,
          target.id,
          date,
          {
            amount: amountValue,
            principalPart: principalValue,
            interestPart: interestValue,
            date,
            accountId,
            recipient: recipient.trim() || undefined,
            reference: reference.trim() || undefined,
            note: note.trim() || undefined,
          },
          loan.version
        );
        if (result.ok) onClose();
        return;
      }
      eventIdRef.current ??= newEventId();
      const eventId = eventIdRef.current;
      const base: LoanRepaymentInput = {
        amount: amountValue,
        principalPart: principalValue,
        interestPart: interestValue,
        date,
        accountId,
        recipient: recipient.trim() || undefined,
        reference: reference.trim() || undefined,
        note: note.trim() || undefined,
      };
      if (advanceValue && advanceValue > 0) {
        const result = await repayWithAdvance(fund.id, loan.id, eventId, { ...base, advance: advanceValue }, loan.version);
        if (result.ok) onClose();
      } else {
        const ok = await recordLoanRepayment(fund.id, loan.id, eventId, base);
        if (ok) onClose();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      density="compact"
      isOpen={visible}
      onClose={onClose}
      title={mode === "correct" ? "Correct this repayment" : "Record a bank repayment"}
      footer={
        <SheetActions
          secondary={{ label: "Cancel", onPress: onClose }}
          primary={{ label: mode === "correct" ? "Save correction" : "Record repayment", onPress: submit, disabled: busy || !ready, loading: busy }}
        />
      }
    >
      <View style={styles.body}>
        <Text style={helper}>
          {mode === "correct"
            ? "Replaces the original entry with these corrected details. The original stays in the history, struck through."
            : "Enter exactly what the bank's statement shows — this is never suggested from the projected schedule."}
        </Text>

        <View style={styles.group}>
          <Text style={label}>Amount ({currency}) *</Text>
          <Input leadingIcon={<CurrencyPrefix />} value={amount} onChangeText={setAmount} placeholder="e.g. 10661.85" keyboardType="decimal-pad" accessibilityLabel="Amount" />
        </View>

        <View style={styles.row2}>
          <View style={[styles.group, styles.flex]}>
            <Text style={label}>Principal part *</Text>
            <Input leadingIcon={<CurrencyPrefix />} value={principalPart} onChangeText={setPrincipalPart} placeholder="0.00" keyboardType="decimal-pad" accessibilityLabel="Principal part" />
          </View>
          <View style={[styles.group, styles.flex]}>
            <Text style={label}>Interest part *</Text>
            <Input leadingIcon={<CurrencyPrefix />} value={interestPart} onChangeText={setInterestPart} placeholder="0.00" keyboardType="decimal-pad" accessibilityLabel="Interest part" />
          </View>
        </View>
        <Text style={helper}>Principal + interest must equal the amount.</Text>

        {mode === "record" ? (
          <View style={styles.group}>
            <Text style={label}>Organiser advance (optional)</Text>
            <Input
              leadingIcon={<CurrencyPrefix />}
              value={advance}
              onChangeText={setAdvance}
              placeholder="Only if you covered part of this from your own money"
              keyboardType="decimal-pad"
              accessibilityLabel="Organiser advance"
            />
            <Text style={helper}>Leave blank unless you personally covered part of this payment. Goes through the online-only trusted path.</Text>
          </View>
        ) : null}

        <View style={styles.group}>
          <Text style={label}>Paid from *</Text>
          {accounts.length === 0 ? (
            <Text style={helper}>Add a bank or cash account first.</Text>
          ) : (
            <View style={styles.chips}>
              {accounts.map((a) => (
                <Chip key={a.id} label={a.name} selected={accountId === a.id} onPress={() => setAccountId(a.id)} accessibilityLabel={`Account ${a.name}`} />
              ))}
            </View>
          )}
        </View>

        <View style={styles.group}>
          <Text style={label}>Date</Text>
          <DateField value={date} onChange={setDate} accessibilityLabel="Date" />
        </View>

        <View style={styles.group}>
          <Text style={label}>Paid to (optional)</Text>
          <Input value={recipient} onChangeText={setRecipient} placeholder="e.g. SBI" accessibilityLabel="Paid to" />
        </View>
        <View style={styles.group}>
          <Text style={label}>Reference (optional)</Text>
          <Input value={reference} onChangeText={setReference} placeholder="e.g. UTR or receipt no." accessibilityLabel="Reference" />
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
  row2: { flexDirection: "row", gap: 12 },
  flex: { flex: 1 },
  label: { fontSize: 12, fontWeight: "700" },
  helper: { fontSize: 11 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
});
