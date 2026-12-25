import { useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import { Modal } from "@/components/common/Modal";
import { SheetActions } from "@/components/common/SheetActions";
import { Input } from "@/components/ui/Input";
import { appDialog } from "@/lib/appDialog";
import { toast } from "@/lib/toast";
import { GROUP_LOAN_LIMITS } from "@/shared/types/groupFundLoan";
import { groupFundIssueMessage } from "@/shared/utils/groupFundMessages";
import { useTheme } from "@/theme/ThemeProvider";

export type GroupLoanReopenSheetProps = {
  visible: boolean;
  newEventId: () => string;
  onClose: () => void;
  onSubmit: (eventId: string, input: { approved: boolean; reason: string }) => Promise<boolean>;
};

/**
 * Group Loan Phase 5B: reopens a closed loan, for a correction that changes
 * its principal. `buildReopenGroupLoan` itself requires a non-empty,
 * ≤500-char reason and explicit approval — both enforced here before
 * submission, and approval is a genuine confirmation dialog, not a default.
 */
export function GroupLoanReopenSheet({ visible, newEventId, onClose, onSubmit }: GroupLoanReopenSheetProps) {
  const { theme } = useTheme();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const eventIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    eventIdRef.current = null;
    setReason("");
  }, [visible]);

  const label = [styles.label, { color: theme.colors.foreground }];
  const helper = [styles.helper, { color: theme.colors.mutedForeground }];
  const trimmed = reason.trim();
  const ready = trimmed.length > 0 && trimmed.length <= GROUP_LOAN_LIMITS.reopenReasonMax;

  const submit = async (approved: boolean) => {
    eventIdRef.current ??= newEventId();
    setBusy(true);
    try {
      const ok = await onSubmit(eventIdRef.current, { approved, reason: trimmed });
      if (ok) onClose();
    } finally {
      setBusy(false);
    }
  };

  const confirm = () => {
    if (!trimmed) {
      toast.error(groupFundIssueMessage(["reason_required"]));
      return;
    }
    if (trimmed.length > GROUP_LOAN_LIMITS.reopenReasonMax) {
      toast.error(groupFundIssueMessage(["note_too_long"]));
      return;
    }
    appDialog.show({
      title: "Reopen this loan?",
      message: `This puts the loan back to active so a correction can change its principal. The reason you gave: "${trimmed}"`,
      buttons: [
        { text: "Not yet", style: "cancel" },
        { text: "Approve and reopen", onPress: () => void submit(true) },
      ],
    });
  };

  return (
    <Modal
      density="compact"
      isOpen={visible}
      onClose={onClose}
      title="Reopen this loan"
      footer={<SheetActions secondary={{ label: "Cancel", onPress: onClose }} primary={{ label: "Review and reopen", onPress: confirm, disabled: busy || !ready, loading: busy }} />}
    >
      <View style={styles.body}>
        <Text style={helper}>
          Only needed to correct a closed loan's repayment with a different principal. Its history, schedule and earlier allocations are untouched either way.
        </Text>
        <View style={styles.group}>
          <Text style={label}>Reason *</Text>
          <Input value={reason} onChangeText={setReason} placeholder="Why this loan needs to be reopened" accessibilityLabel="Reason" multiline />
          <Text style={helper}>{trimmed.length}/{GROUP_LOAN_LIMITS.reopenReasonMax}</Text>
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
