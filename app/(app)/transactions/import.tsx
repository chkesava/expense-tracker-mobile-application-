import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from "react-native";
import { useLocalSearchParams, useRouter, type Href } from "expo-router";
import { AlertTriangle, ArrowLeft, CheckCircle2, Copy, Pencil, Share2, XCircle } from "lucide-react-native";

import { ExpenseForm, type ExpenseFormInitialValues } from "@/components/ExpenseForm";
import { Amount } from "@/components/common/Amount";
import { EmptyState } from "@/components/common/EmptyState";
import { Modal } from "@/components/common/Modal";
import { PageShell } from "@/components/layout/PageShell";
import { usePageListBottomPadding } from "@/components/layout/usePageListBottomPadding";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Chip } from "@/components/ui/Chip";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { useAccounts } from "@/hooks/useAccounts";
import { useDisplayCurrency } from "@/hooks/useDisplayCurrency";
import { useExpenses } from "@/hooks/useExpenses";
import { useIncomes } from "@/hooks/useIncomes";
import { useMerchantOverridesOnce } from "@/hooks/useMerchantOverridesOnce";
import { appDialog } from "@/lib/appDialog";
import { friendlyErrorMessage, logError, logWarning } from "@/lib/errors";
import { writeSavedMessage } from "@/lib/firestoreWrite";
import { forgetShareImport, getShareImport } from "@/lib/pendingShareImport";
import { clearPersistedShareImport, loadPersistedShareImport } from "@/lib/pendingShareImportStorage";
import { toast } from "@/lib/toast";
import { findSavedByUpiReference } from "@/lib/upiImportDuplicates";
import { clearSharedFiles, type SharedContent } from "@/modules/share-receiver";
import { useAuth } from "@/providers/AuthProvider";
import { useNetwork } from "@/providers/NetworkProvider";
import { useSettings } from "@/providers/SettingsProvider";
import { createExpense, createIncome } from "@/services/ledger/createLedgerTransaction";
import { extractTransactionFromImage, UpiReceiptOcrError } from "@/services/upiReceiptOcrService";
import { currentMonthKey, monthFromDateKey, todayDateKey } from "@/shared/utils/dates";
import { transactionHref } from "@/shared/utils/transactionRef";
import {
  buildImportExpenseInput,
  buildImportIncomeInput,
  importNote,
  PAYMENT_APP_LABELS,
  pickImportSource,
} from "@/shared/utils/upiImport/review";
import { canSaveImportedTransaction, extractUpiTransaction, looksLikeUpiReceipt } from "@/shared/utils/upiImport/extract";
import { hasHardDuplicate, softDuplicates, type DuplicateMatch } from "@/shared/utils/upiImport/duplicates";
import { suggestForImport } from "@/shared/utils/upiImport/suggest";
import { matchAccountForHint, type AccountMatchResult } from "@/shared/utils/upiImport/accountMatch";
import { getAccountKind } from "@/shared/utils/accountKind";
import { useAccountTypes } from "@/hooks/useAccountTypes";
import { loadUpiAccountHints, rememberUpiAccountHint, type UpiAccountHintMap } from "@/lib/upiAccountHintMemory";
import type { ImportedTransaction, ImportWarning } from "@/shared/utils/upiImport/types";
import { useTheme } from "@/theme/ThemeProvider";
import { withAlpha } from "@/theme/surfaces";

/**
 * SPENDLY-809: Review Transaction. A receipt shared from a UPI app lands
 * here parsed (text on-device, screenshots through the OCR function), with a
 * merchant and category suggestion and a duplicate check. Nothing is saved
 * until the user taps Save; the write goes through createExpense /
 * createIncome like every other transaction.
 */

type Direction = "expense" | "income";

type OcrState =
  | { status: "idle" | "loading" }
  | { status: "error"; error: UpiReceiptOcrError }
  | { status: "done" };

type HardCheck =
  | { status: "idle" | "checking" }
  | { status: "done"; matches: DuplicateMatch[] }
  | { status: "failed" };

const WARNING_COPY: Record<ImportWarning, string> = {
  unsupported_text: "This doesn't look like a UPI receipt.",
  no_amount: "No amount was found. Add it with Edit Details.",
  ambiguous_amount: "Several amounts were found. Check the amount.",
  no_merchant: "No merchant or recipient was found.",
  no_reference: "No UPI reference was found, so duplicates can't be ruled out.",
  no_date: "No date was found; today is assumed.",
  unknown_direction: "Choose whether money was paid or received.",
  failed_transaction: "This receipt shows a failed payment. It won't be saved.",
  pending_transaction: "This payment is still pending. Save it only once it completes.",
  low_confidence: "The screenshot was hard to read. Check every detail.",
};

export default function ShareImportScreen() {
  const router = useRouter();
  const { theme } = useTheme();
  const { shareId } = useLocalSearchParams<{ shareId?: string }>();
  const bottomPadding = usePageListBottomPadding();
  const { user } = useAuth();
  const uid = user?.uid;
  const { settings } = useSettings();
  const { accounts } = useAccounts();
  const { accountTypes } = useAccountTypes();
  const { expenses } = useExpenses();
  const { incomes } = useIncomes();
  const overrides = useMerchantOverridesOnce(true);
  const { isOnline } = useNetwork();
  const displayCurrency = useDisplayCurrency();

  const [shared, setShared] = useState<SharedContent | null>(() => getShareImport(shareId));
  const [restoring, setRestoring] = useState(!shared);

  // A share that was never saved (offline OCR, app closed) comes back from storage.
  useEffect(() => {
    if (shared) return;
    let cancelled = false;
    loadPersistedShareImport()
      .then((content) => {
        if (cancelled) return;
        if (content && (!shareId || content.id === shareId)) setShared(content);
      })
      .catch((error) => logWarning("shareImport.restore", error))
      .finally(() => {
        if (!cancelled) setRestoring(false);
      });
    return () => {
      cancelled = true;
    };
  }, [shared, shareId]);

  const source = useMemo(
    () => (shared ? pickImportSource(shared, looksLikeUpiReceipt, (text) => extractUpiTransaction(text).amount !== null) : "none"),
    [shared]
  );
  const imageFile = useMemo(() => shared?.files.find((f) => f.mimeType.toLowerCase().startsWith("image/")) ?? null, [shared]);

  const textTx = useMemo<ImportedTransaction | null>(
    () => (shared && source === "text" && shared.text ? extractUpiTransaction(shared.text) : null),
    [shared, source]
  );
  const [ocrTx, setOcrTx] = useState<ImportedTransaction | null>(null);
  const [ocr, setOcr] = useState<OcrState>({ status: "idle" });
  const ocrRunRef = useRef(0);

  const runOcr = useCallback(async () => {
    if (!imageFile) return;
    const run = ++ocrRunRef.current;
    setOcr({ status: "loading" });
    try {
      const result = await extractTransactionFromImage(imageFile);
      if (run !== ocrRunRef.current) return;
      setOcrTx(result);
      setOcr({ status: "done" });
    } catch (error) {
      if (run !== ocrRunRef.current) return;
      const typed = error instanceof UpiReceiptOcrError ? error : new UpiReceiptOcrError("server", friendlyErrorMessage(error, "Receipt scanning failed."));
      if (typed.kind === "server" || typed.kind === "timeout") logError("shareImport.ocr", error);
      setOcr({ status: "error", error: typed });
    }
  }, [imageFile]);

  useEffect(() => {
    if (source === "image" && ocr.status === "idle") void runOcr();
  }, [source, ocr.status, runOcr]);

  const tx = source === "text" ? textTx : source === "image" ? ocrTx : null;

  // ── The user's picks ──────────────────────────────────────────────────────
  const [amount, setAmount] = useState<number | null>(null);
  const [direction, setDirection] = useState<Direction | null>(null);
  const [accountId, setAccountId] = useState<string>("");
  const [accountMatch, setAccountMatch] = useState<AccountMatchResult | null>(null);
  const [hintMemory, setHintMemory] = useState<UpiAccountHintMap | null>(null);
  const [showAllAccounts, setShowAllAccounts] = useState(false);
  const [allowDuplicate, setAllowDuplicate] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    if (!tx) return;
    setAmount(tx.amount);
    setDirection(tx.direction === "unknown" ? null : tx.direction);
    setAllowDuplicate(false);
  }, [tx]);

  // The user's earlier "this hint means this account" choices, per uid.
  useEffect(() => {
    if (!uid) return;
    let cancelled = false;
    loadUpiAccountHints(uid)
      .then((map) => {
        if (!cancelled) setHintMemory(map);
      })
      .catch(() => {
        if (!cancelled) setHintMemory({});
      });
    return () => {
      cancelled = true;
    };
  }, [uid]);

  const matchableAccounts = useMemo(() => {
    const typeNames = new Map(accountTypes.map((t) => [t.id, t.name] as const));
    return accounts.map((a) => ({
      id: a.id,
      name: a.name,
      last4: a.last4,
      institutionName: a.institutionName,
      institutionId: a.institutionId,
      kind: getAccountKind(typeNames.get(a.typeId) || ""),
    }));
  }, [accounts, accountTypes]);

  // "Debited from slice XXXX5365" → the Spendly account, or a question.
  useEffect(() => {
    if (!tx || hintMemory === null) return;
    const result = matchAccountForHint(tx.accountHint, matchableAccounts, hintMemory);
    setAccountMatch(result);
    setAccountId(result.accountId ?? "");
    setShowAllAccounts(false);
  }, [tx, matchableAccounts, hintMemory]);

  const chooseAccount = (id: string) => {
    setAccountId(id);
    if (uid && accountMatch?.hint) {
      void rememberUpiAccountHint(uid, accountMatch.hint.key, id).then(setHintMemory).catch(() => undefined);
    }
  };
  const accountQuestionOpen = Boolean(accountMatch?.needsUserChoice) && !accountId;

  const date = tx?.date ?? todayDateKey(settings.timezone);
  const suggestion = useMemo(() => (tx ? suggestForImport({ ...tx, direction: direction ?? tx.direction }, overrides) : null), [tx, direction, overrides]);

  // ── Duplicates ────────────────────────────────────────────────────────────
  const soft = useMemo(
    () =>
      tx && direction && amount !== null
        ? softDuplicates({ amount, date, direction, merchantName: tx.merchantName, referenceId: tx.referenceId }, { expenses, incomes })
        : [],
    [tx, direction, amount, date, expenses, incomes]
  );
  const [hard, setHard] = useState<HardCheck>({ status: "idle" });
  const checkHard = useCallback(async () => {
    if (!uid || !tx) return;
    if (!tx.referenceId) {
      setHard({ status: "done", matches: [] });
      return;
    }
    setHard({ status: "checking" });
    try {
      const matches = await findSavedByUpiReference(uid, tx.referenceId);
      setHard({ status: "done", matches });
    } catch (error) {
      logWarning("shareImport.duplicateCheck", error);
      setHard({ status: "failed" });
    }
  }, [uid, tx]);
  useEffect(() => {
    void checkHard();
  }, [checkHard]);

  const hardMatches = hard.status === "done" ? hard.matches : [];
  const blockedByDuplicate = hasHardDuplicate(hardMatches) && !allowDuplicate;

  // ── Save ──────────────────────────────────────────────────────────────────
  const finish = useCallback(
    async (href: Href | null) => {
      if (shared) forgetShareImport(shared.id);
      await clearPersistedShareImport();
      clearSharedFiles().catch((error) => logWarning("shareImport.clearFiles", error));
      if (href) router.replace(href);
      else if (router.canGoBack()) router.back();
      else router.replace("/" as Href);
    },
    [router, shared]
  );

  const canSave =
    Boolean(tx && uid && suggestion) &&
    amount !== null &&
    amount > 0 &&
    direction !== null &&
    tx?.status !== "failed" &&
    hard.status !== "checking" &&
    !blockedByDuplicate &&
    !accountQuestionOpen &&
    !saving;

  const handleSave = async () => {
    if (!tx || !uid || !suggestion || amount === null || !direction) return;
    if (settings.lockPastMonths && monthFromDateKey(date) < currentMonthKey(settings.timezone)) {
      toast.error("Past months are locked in settings");
      return;
    }
    setSaving(true);
    try {
      const review = { tx, suggestion, amount, direction, date, accountId, defaultCategory: settings.defaultCategory };
      if (direction === "expense") {
        const { id, outcome } = await createExpense(uid, buildImportExpenseInput(review));
        toast.success(writeSavedMessage(outcome, "Expense logged"));
        await finish(transactionHref({ kind: "expense", id }, accountId || null) as Href);
      } else {
        const { id, outcome } = await createIncome(uid, buildImportIncomeInput(review));
        toast.success(writeSavedMessage(outcome, "Income logged"));
        await finish(transactionHref({ kind: "income", id }, accountId || null) as Href);
      }
    } catch (error) {
      logError("shareImport.save", error);
      toast.error(friendlyErrorMessage(error, "Couldn't save this transaction"));
    } finally {
      setSaving(false);
    }
  };

  const confirmSaveAnyway = () => {
    appDialog.alert("Save a second copy?", "A transaction with this UPI reference is already saved. Save it again only if you are sure it is a different payment.", [
      { text: "Cancel", style: "cancel" },
      { text: "Save anyway", style: "destructive", onPress: () => setAllowDuplicate(true) },
    ]);
  };

  const discard = () => {
    appDialog.alert("Discard this receipt?", "Nothing has been saved.", [
      { text: "Keep", style: "cancel" },
      { text: "Discard", style: "destructive", onPress: () => void finish(null) },
    ]);
  };

  const editInitialValues = useMemo<ExpenseFormInitialValues | undefined>(() => {
    if (!tx || !suggestion) return undefined;
    const kind: Direction = direction ?? "expense";
    return {
      type: kind,
      amount: amount ?? undefined,
      date,
      time: tx.time ?? undefined,
      category: kind === "expense" ? suggestion.category ?? undefined : undefined,
      subcategory: kind === "expense" ? suggestion.subcategory ?? undefined : undefined,
      source: kind === "income" ? suggestion.incomeSource ?? undefined : undefined,
      accountId: accountId || undefined,
      note: importNote(tx, suggestion.merchantName),
      provenance: buildImportExpenseInput({ tx, suggestion, amount: amount ?? 0, direction: kind, date, accountId }).provenance,
    };
  }, [tx, suggestion, direction, amount, date, accountId]);

  // ── Render ────────────────────────────────────────────────────────────────
  const goBack = () => {
    if (router.canGoBack()) router.back();
    else router.replace("/" as Href);
  };

  const header = (
    <View style={styles.header}>
      <Button variant="tonal" size="icon" onPress={goBack} accessibilityLabel="Go back">
        <ArrowLeft size={20} color={theme.colors.onSecondaryContainer} />
      </Button>
      <Text style={[styles.headerTitle, { color: theme.colors.foreground, fontSize: theme.typography.lg }]}>Review Transaction</Text>
      <View style={styles.headerSpacer} />
    </View>
  );

  const muted = { color: theme.colors.mutedForeground, fontSize: theme.typography.sm };
  const value = { color: theme.colors.foreground, fontSize: theme.typography.sm, fontWeight: "600" as const };

  if (!shared) {
    return (
      <PageShell scrollable={false} layout="readable">
        {header}
        {restoring ? (
          <ActivityIndicator color={theme.colors.primary} style={{ marginTop: 32 }} />
        ) : (
          <EmptyState
            icon={<Share2 size={28} color={theme.colors.primary} />}
            title="Nothing to import"
            description="Share a UPI payment receipt from Google Pay, PhonePe, Paytm or BHIM and choose Spendly to review it here."
            primaryAction={{ label: "Back", onPress: goBack }}
          />
        )}
      </PageShell>
    );
  }

  if (source === "none" || source === "pdf") {
    return (
      <PageShell scrollable={false} layout="readable">
        {header}
        <EmptyState
          icon={<XCircle size={28} color={theme.colors.destructive} />}
          title={source === "pdf" ? "PDF receipts aren't supported yet" : "Nothing Spendly can read"}
          description={
            source === "pdf"
              ? "Share the receipt as text or a screenshot instead."
              : "Share the receipt text or a screenshot from your UPI app."
          }
          primaryAction={{ label: "Discard", onPress: () => void finish(null) }}
        />
      </PageShell>
    );
  }

  if (source === "image" && ocr.status !== "done") {
    const offline = !isOnline || (ocr.status === "error" && ocr.error.kind === "offline");
    return (
      <PageShell scrollable={false} layout="readable">
        {header}
        {ocr.status === "error" ? (
          <EmptyState
            icon={<AlertTriangle size={28} color={theme.colors.warning} />}
            title={offline ? "You're offline" : "Couldn't read the screenshot"}
            description={
              offline
                ? "Reading a screenshot needs an internet connection. Your receipt is kept; connect and try again."
                : ocr.error.message
            }
            primaryAction={ocr.error.retryable || offline ? { label: "Retry", onPress: () => void runOcr() } : undefined}
            secondaryAction={{ label: "Discard", onPress: discard }}
          />
        ) : (
          <View style={styles.center}>
            <ActivityIndicator color={theme.colors.primary} />
            <Text style={[muted, { marginTop: 12 }]}>Reading the screenshot…</Text>
          </View>
        )}
      </PageShell>
    );
  }

  if (!tx) {
    return (
      <PageShell scrollable={false} layout="readable">
        {header}
        <ActivityIndicator color={theme.colors.primary} style={{ marginTop: 32 }} />
      </PageShell>
    );
  }

  const unsupported = tx.warnings.includes("unsupported_text");
  const merchantLabel = suggestion?.merchantName || tx.merchantName || tx.upiId || "Unknown recipient";
  const categoryLabel =
    direction === "income"
      ? suggestion?.incomeSource ?? "Other Income"
      : suggestion?.category
        ? `${suggestion.category} · ${suggestion.subcategory}`
        : settings.defaultCategory || "Choose a category";
  const warnings = tx.warnings.filter((w) => w !== "unsupported_text" && !(w === "unknown_direction" && direction));
  const existing = hardMatches[0];

  return (
    <PageShell scrollable={false} layout="readable">
      {header}
      <ScrollView contentContainerStyle={{ paddingBottom: bottomPadding, gap: 12 }} keyboardShouldPersistTaps="handled">
        {unsupported ? (
          <EmptyState
            icon={<XCircle size={28} color={theme.colors.destructive} />}
            title="This doesn't look like a UPI receipt"
            description="Spendly looks for an amount, a UPI id or a reference. You can still add it by hand."
            primaryAction={{ label: "Add manually", onPress: () => setEditing(true) }}
            secondaryAction={{ label: "Discard", onPress: discard }}
          />
        ) : null}

        {/* Status banners */}
        {tx.status === "failed" ? (
          <Banner tone="error" icon={<XCircle size={18} color={theme.colors.destructive} />} text="Failed payment. This receipt won't be saved as an expense." />
        ) : tx.status === "pending" ? (
          <Banner tone="warning" icon={<AlertTriangle size={18} color={theme.colors.warning} />} text="Pending payment. Save it only once your UPI app shows it completed." />
        ) : null}

        {hard.status === "done" && existing ? (
          <Card density="compact">
            <View style={styles.rowStart}>
              <Copy size={18} color={theme.colors.destructive} />
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={[value, { color: theme.colors.destructive }]}>Already saved</Text>
                <Text style={muted}>
                  A {existing.kind} of {formatMoney(existing.amount, displayCurrency)} on {existing.date}
                  {existing.label ? ` (${existing.label})` : ""} carries the same UPI reference.
                </Text>
                <View style={styles.rowWrap}>
                  <Button variant="tonal" size="sm" onPress={() => void finish(transactionHref({ kind: existing.kind, id: existing.id }) as Href)}>
                    Open existing
                  </Button>
                  {!allowDuplicate ? (
                    <Button variant="text" size="sm" onPress={confirmSaveAnyway}>
                      Save anyway
                    </Button>
                  ) : null}
                </View>
              </View>
            </View>
          </Card>
        ) : hard.status === "failed" ? (
          <Banner tone="warning" icon={<AlertTriangle size={18} color={theme.colors.warning} />} text="Couldn't check for duplicates (offline). Make sure this payment isn't already saved." />
        ) : null}

        {soft.length > 0 && !existing ? (
          <Banner
            tone="warning"
            icon={<Copy size={18} color={theme.colors.warning} />}
            text={`Possible duplicate: a ${soft[0].kind} of ${formatMoney(soft[0].amount, displayCurrency)} on ${soft[0].date}${soft[0].label ? ` (${soft[0].label})` : ""} is already saved.`}
          />
        ) : null}

        {/* Hero */}
        {!unsupported ? (
          <Card>
            <View style={styles.hero}>
              {amount !== null ? (
                <Amount value={amount} currency={displayCurrency} style={[styles.heroAmount, { color: theme.colors.foreground }]} />
              ) : (
                <Text style={[styles.heroAmount, { color: theme.colors.mutedForeground }]}>Amount?</Text>
              )}
              <Text style={[styles.heroMerchant, { color: theme.colors.foreground, fontSize: theme.typography.lg }]}>{merchantLabel}</Text>
              <Text style={[muted, { textAlign: "center" }]}>{categoryLabel}</Text>
              {suggestion?.provenance === "merchant" || suggestion?.provenance === "user_override" ? (
                <Text style={[muted, { fontSize: theme.typography.xs }]}>
                  {suggestion.provenance === "user_override" ? "From your correction" : "Suggested from the merchant"}
                </Text>
              ) : null}
            </View>

            {tx.amountCandidates.length > 1 ? (
              <View style={{ marginTop: 12, gap: 6 }}>
                <Text style={muted}>Which amount is the payment?</Text>
                <View style={styles.rowWrap}>
                  {tx.amountCandidates.map((candidate) => (
                    <Chip key={candidate} label={formatMoney(candidate, displayCurrency)} selected={candidate === amount} onPress={() => setAmount(candidate)} />
                  ))}
                </View>
              </View>
            ) : null}

            {tx.direction === "unknown" ? (
              <View style={{ marginTop: 12, gap: 6 }}>
                <Text style={muted}>Was this money paid or received?</Text>
                <SegmentedControl<Direction>
                  options={[
                    { value: "expense", label: "Paid (expense)" },
                    { value: "income", label: "Received (income)" },
                  ]}
                  value={direction ?? "expense"}
                  onChange={setDirection}
                />
              </View>
            ) : null}
          </Card>
        ) : null}

        {/* Details */}
        {!unsupported ? (
          <Card title="Details" density="compact">
            <DetailRow label="Date" value={tx.time ? `${date} · ${tx.time}` : date} muted={muted} valueStyle={value} />
            <DetailRow label="Payment method" value="UPI" muted={muted} valueStyle={value} />
            <DetailRow label="Source" value={PAYMENT_APP_LABELS[tx.paymentApp]} muted={muted} valueStyle={value} />
            {tx.upiId ? <DetailRow label="UPI ID" value={tx.upiId} muted={muted} valueStyle={value} /> : null}
            {tx.referenceId ? <DetailRow label="Transaction ID" value={tx.referenceId} muted={muted} valueStyle={value} selectable /> : null}
            {tx.secondaryReferenceId ? <DetailRow label="App reference" value={tx.secondaryReferenceId} muted={muted} valueStyle={value} selectable /> : null}
            {tx.accountHint ? <DetailRow label="Paid by" value={tx.accountHint} muted={muted} valueStyle={value} /> : null}
            {accountId ? <DetailRow label="Account" value={accounts.find((a) => a.id === accountId)?.name ?? accountId} muted={muted} valueStyle={value} /> : null}
            {tx.note ? <DetailRow label="Remark" value={tx.note} muted={muted} valueStyle={value} /> : null}
            <DetailRow label="Read from" value={tx.method === "ocr" ? "Screenshot" : "Shared text"} muted={muted} valueStyle={value} />
          </Card>
        ) : null}

        {!unsupported && accountMatch && (accountMatch.needsUserChoice || accounts.length > 1) ? (
          <Card title="Paid from" density="compact">
            <Text style={muted}>
              {tx.accountHint
                ? accountQuestionOpen
                  ? `The receipt says "${tx.accountHint}". Which Spendly account is that?`
                  : `Receipt: "${tx.accountHint}"`
                : "The receipt doesn't say which account paid. Choose one."}
            </Text>
            <View style={styles.rowWrap}>
              {(showAllAccounts || accountMatch.candidates.length === 0
                ? accounts.map((a) => ({ id: a.id, reasons: [] as string[] }))
                : accountMatch.candidates
              ).map((candidate) => {
                const account = accounts.find((a) => a.id === candidate.id);
                if (!account) return null;
                return <Chip key={candidate.id} label={account.name} selected={candidate.id === accountId} onPress={() => chooseAccount(candidate.id)} />;
              })}
              {!showAllAccounts && accountMatch.candidates.length > 0 && accountMatch.candidates.length < accounts.length ? (
                <Chip label="Other account…" selected={false} onPress={() => setShowAllAccounts(true)} />
              ) : null}
            </View>
            {accountId && accountMatch.candidates.find((c) => c.id === accountId)?.reasons.length ? (
              <Text style={[muted, { fontSize: theme.typography.xs, marginTop: 6 }]}>
                Matched by {accountMatch.candidates.find((c) => c.id === accountId)!.reasons.join(", ")}. Your choice is remembered for this source.
              </Text>
            ) : null}
          </Card>
        ) : null}

        {warnings.length > 0 && !unsupported ? (
          <Card title="Check these details" density="compact" icon={<AlertTriangle size={18} color={theme.colors.warning} />}>
            {warnings.map((w) => (
              <Text key={w} style={[muted, { paddingVertical: 2 }]}>
                • {WARNING_COPY[w]}
              </Text>
            ))}
          </Card>
        ) : null}

        {!unsupported ? (
          <View style={{ gap: 10, marginTop: 4 }}>
            <Button variant="outline" onPress={() => setEditing(true)} disabled={saving}>
              <View style={styles.buttonContent}>
                <Pencil size={16} color={theme.colors.primary} />
                <Text style={{ color: theme.colors.primary, fontWeight: "700" }}>Edit Details</Text>
              </View>
            </Button>
            <Button onPress={() => void handleSave()} disabled={!canSave} loading={saving}>
              <View style={styles.buttonContent}>
                <CheckCircle2 size={16} color={theme.colors.primaryForeground} />
                <Text style={{ color: theme.colors.primaryForeground, fontWeight: "700" }}>{direction === "income" ? "Save Income" : "Save Expense"}</Text>
              </View>
            </Button>
            <Button variant="text" onPress={discard} disabled={saving}>
              Discard
            </Button>
          </View>
        ) : null}

        <Text style={[muted, { fontSize: theme.typography.xs, textAlign: "center", paddingHorizontal: 12 }]}>
          Nothing is saved until you tap Save. Spendly never reads your messages or notifications; only what you share.
        </Text>
      </ScrollView>

      <Modal isOpen={editing} onClose={() => setEditing(false)} title={direction === "income" ? "Edit Income" : "Edit Expense"} density="compact">
        {editing ? (
          <ExpenseForm
            embedded
            initialType={direction ?? "expense"}
            initialValues={editInitialValues}
            onSuccess={() => {
              setEditing(false);
              void finish(null);
            }}
            onCancel={() => setEditing(false)}
          />
        ) : null}
      </Modal>
    </PageShell>
  );
}

function formatMoney(amount: number, currency: string): string {
  const symbol = currency === "INR" ? "₹" : `${currency} `;
  return `${symbol}${amount.toLocaleString("en-IN", { minimumFractionDigits: amount % 1 === 0 ? 0 : 2, maximumFractionDigits: 2 })}`;
}

function DetailRow({ label, value, muted, valueStyle, selectable }: { label: string; value: string; muted: object; valueStyle: object; selectable?: boolean }) {
  return (
    <View style={styles.detailRow}>
      <Text style={muted}>{label}</Text>
      <Text selectable={selectable} numberOfLines={2} style={[valueStyle, styles.detailValue]}>
        {value}
      </Text>
    </View>
  );
}

function Banner({ tone, icon, text }: { tone: "warning" | "error"; icon: React.ReactNode; text: string }) {
  const { theme } = useTheme();
  const color = tone === "error" ? theme.colors.destructive : theme.colors.warning;
  return (
    <View style={[styles.banner, { backgroundColor: withAlpha(color, 0.12), borderColor: withAlpha(color, 0.35) }]}>
      {icon}
      <Text style={{ flex: 1, color: theme.colors.foreground, fontSize: theme.typography.sm }}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 16, paddingHorizontal: 4 },
  headerSpacer: { width: 48 },
  headerTitle: { fontWeight: "800" },
  center: { alignItems: "center", justifyContent: "center", paddingVertical: 48 },
  hero: { alignItems: "center", gap: 4, paddingVertical: 8 },
  heroAmount: { fontSize: 36, fontWeight: "800" },
  heroMerchant: { fontWeight: "700", textAlign: "center" },
  rowStart: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  rowWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 6 },
  detailRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: 12, paddingVertical: 6 },
  detailValue: { flex: 1, textAlign: "right" },
  banner: { flexDirection: "row", alignItems: "center", gap: 10, borderWidth: 1, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 10 },
  buttonContent: { flexDirection: "row", alignItems: "center", gap: 8 },
});
