import { appDialog } from "@/lib/appDialog";
import { useEffect, useMemo, useState } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Banknote, Check, CreditCard, PiggyBank } from "lucide-react-native";

import { InstitutionSearchField } from "@/components/accounts/InstitutionSearchField";
import { CurrencyPrefix } from "@/components/common/CurrencyPrefix";
import { Modal } from "@/components/common/Modal";
import { SheetActions } from "@/components/common/SheetActions";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { useAccountEntries } from "@/hooks/useAccountEntries";
import { useAccountPayments } from "@/hooks/useAccountPayments";
import { useAuth } from "@/providers/AuthProvider";
import { useAccounts } from "@/hooks/useAccounts";
import { useAccountTransfers } from "@/hooks/useAccountTransfers";
import { useAccountTypes } from "@/hooks/useAccountTypes";
import { useExpenses } from "@/hooks/useExpenses";
import { useIncomes } from "@/hooks/useIncomes";
import { logError } from "@/lib/errors";
import { toast } from "@/lib/toast";
import { rebuildFinancialSummaries } from "@/services/ledger/rebuildFinancialSummaries";
import type { Account } from "@/shared/types/expense";
import { getInstitutionById } from "@/shared/data/institutions";
import {
  getAccountLast4,
  normalizeLast4,
  requiresCatalogInstitution,
  suggestedAccountDisplayName,
} from "@/shared/utils/accountIdentity";
import { canonicalAccountTypeId, getAccountKind } from "@/shared/utils/accountKind";
import { matchCatalogEntry } from "@/shared/data/accountTypeCatalog";
import {
  CASH_DENOMINATIONS,
  cashDenominationTotal,
} from "@/shared/utils/cashDenominations";
import { getAccountTypeIcon } from "@/components/accounts/accountTypeIcons";
import { savingsInterestToggleError } from "@/shared/utils/accountEntrySources";
import { effectiveBalanceAsOfDate } from "@/shared/utils/accountBaseline";
import { formatDateKey } from "@/shared/utils/dates";
import { useTheme } from "@/theme/ThemeProvider";
import { useSurfaces } from "@/theme/surfaces";
import { haptic } from "@/lib/haptics";
import { DateField } from "@/components/common/DateField";
import { ACCOUNT_COLORS, ACCOUNT_COLOR_INK, type AutopayAmountMode } from "@/shared/types/expense";
import { LeadDaysChips } from "@/components/lowBalance/LeadDaysChips";
import { ChipRow, RowSwitch } from "@/components/settings/SettingsControls";
import { useSettings } from "@/providers/SettingsProvider";
import { isAutopayAmountMode, isValidLeadDays } from "@/shared/utils/lowBalanceAlerts";

export interface EditAccountModalProps {
  isOpen: boolean;
  onClose: () => void;
  account?: Account | null;
}

export function EditAccountModal({
  isOpen,
  onClose,
  account,
}: EditAccountModalProps) {
  const { theme } = useTheme();
  const surfaces = useSurfaces();
  const { user } = useAuth();
  const { accounts, addAccount, updateAccount, deleteAccount } = useAccounts();
  const { settings } = useSettings();
  const { accountTypes } = useAccountTypes();
  const { expenses } = useExpenses();
  const { incomes } = useIncomes();
  const { entries } = useAccountEntries();
  const { payments } = useAccountPayments();
  const { transfers } = useAccountTransfers();

  const isEditing = !!account?.id;

  const [name, setName] = useState("");
  const [displayNameTouched, setDisplayNameTouched] = useState(false);
  const [typeId, setTypeId] = useState("");
  const [institutionId, setInstitutionId] = useState("");
  const [openingBalance, setOpeningBalance] = useState("");
  const [balanceAsOfDate, setBalanceAsOfDate] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [creditLimit, setCreditLimit] = useState("");
  const [billGenerationDay, setBillGenerationDay] = useState("");
  // SPENDLY-801: daily interest crediting (savings_account/salary_account only).
  const [interestEnabled, setInterestEnabled] = useState(false);
  const [annualInterestRate, setAnnualInterestRate] = useState("");
  const [interestEffectiveStartDate, setInterestEffectiveStartDate] = useState("");
  const [color, setColor] = useState<string>(ACCOUNT_COLORS[0]);
  const [denominations, setDenominations] = useState<Record<string, string>>({});
  // SPENDLY-798: card autopay. Alerts only; Spendly never pays the bill.
  const [autopayFrom, setAutopayFrom] = useState("");
  const [autopayMode, setAutopayMode] = useState<AutopayAmountMode>("total");
  const [autopayLeadDays, setAutopayLeadDays] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (account) {
      setName(account.displayName || account.name || "");
      setDisplayNameTouched(true);
      setTypeId(account.typeId || (accountTypes[0]?.id ?? ""));
      setInstitutionId(getInstitutionById(account.institutionId)?.id ?? "");
      setOpeningBalance(
        account.openingBalance !== undefined ? String(account.openingBalance) : "0"
      );
      const today = formatDateKey(new Date());
      const ledgerDates = [
        ...expenses.filter((item) => item.accountId === account.id).map((item) => item.date),
        ...incomes.filter((item) => item.accountId === account.id).map((item) => item.date),
        ...entries.filter((item) => item.accountId === account.id).map((item) => item.date),
        ...payments
          .filter(
            (item) =>
              item.fromAccountId === account.id || item.toAccountId === account.id
          )
          .map((item) => item.date),
        ...transfers
          .filter(
            (item) =>
              item.fromAccountId === account.id || item.toAccountId === account.id
          )
          .map((item) => item.date),
      ];
      setBalanceAsOfDate(
        effectiveBalanceAsOfDate(account.balanceAsOfDate, ledgerDates, today) || ""
      );
      setAccountNumber(getAccountLast4(account) || account.accountNumber || "");
      setCreditLimit(
        account.creditLimit !== undefined ? String(account.creditLimit) : ""
      );
      setBillGenerationDay(
        account.billGenerationDay != null
          ? String(account.billGenerationDay)
          : ""
      );
      setInterestEnabled(account.interestEnabled === true);
      setAnnualInterestRate(
        account.annualInterestRate !== undefined ? String(account.annualInterestRate) : ""
      );
      setInterestEffectiveStartDate(account.interestEffectiveStartDate || "");
      setColor(account.color || ACCOUNT_COLORS[0]);
      const counts = account.cashDenominations || {};
      setDenominations(
        Object.fromEntries(
          CASH_DENOMINATIONS.map((d) => [
            String(d),
            counts[String(d) as keyof typeof counts]
              ? String(counts[String(d) as keyof typeof counts])
              : "",
          ])
        )
      );
      setAutopayFrom(account.autopayFromAccountId || "");
      setAutopayMode(isAutopayAmountMode(account.autopayAmountMode) ? account.autopayAmountMode : "total");
      setAutopayLeadDays(isValidLeadDays(account.autopayLeadDays) ? account.autopayLeadDays : null);
    } else {
      setName("");
      setDisplayNameTouched(false);
      setTypeId(accountTypes[0]?.id ?? "");
      setInstitutionId("");
      setOpeningBalance("0");
      setBalanceAsOfDate("");
      setAccountNumber("");
      setCreditLimit("");
      setBillGenerationDay("");
      setInterestEnabled(false);
      setAnnualInterestRate("");
      setInterestEffectiveStartDate("");
      setColor(ACCOUNT_COLORS[0]);
      setDenominations({});
      setAutopayFrom("");
      setAutopayMode("total");
      setAutopayLeadDays(null);
    }
  }, [account, accountTypes, isOpen]);

  const selectedTypeName = useMemo(() => {
    const t = accountTypes.find((item) => item.id === typeId);
    return t ? t.name : "";
  }, [accountTypes, typeId]);

  const accountTypeId = canonicalAccountTypeId(selectedTypeName);
  const isCreditCard = getAccountKind(selectedTypeName) === "credit";
  const isCash = accountTypeId === "cash";
  // SPENDLY-801: only a savings_account/salary_account catalog type is eligible.
  const catalogId = matchCatalogEntry(selectedTypeName).id;
  const isInterestEligible = catalogId === "savings_account" || catalogId === "salary_account";
  // Accounts a card's autopay can debit: anything but a card, never this one.
  const payingAccounts = useMemo(
    () =>
      accounts.filter(
        (a) =>
          a.id !== account?.id &&
          getAccountKind(accountTypes.find((t) => t.id === a.typeId)?.name || "") !== "credit"
      ),
    [accounts, accountTypes, account?.id]
  );
  const needsInstitution = requiresCatalogInstitution(accountTypeId);
  const catalogInstitution = getInstitutionById(institutionId);
  const suggestedName = suggestedAccountDisplayName(
    catalogInstitution,
    accountTypeId
  );

  const denominationTotal = useMemo(() => {
    const counts = Object.fromEntries(
      Object.entries(denominations).map(([key, value]) => [key, Number(value) || 0])
    );
    return cashDenominationTotal(counts);
  }, [denominations]);
  const denominationHasEntries = Object.values(denominations).some(
    (value) => (Number(value) || 0) > 0
  );
  const denominationBalance = isEditing
    ? (account?.currentBalance ?? account?.openingBalance ?? 0)
    : parseFloat(openingBalance) || 0;
  const denominationMismatch =
    isCash && denominationHasEntries && denominationTotal !== denominationBalance;

  const linkedStats = useMemo(() => {
    if (!account?.id) return { total: 0, countExp: 0, countInc: 0 };
    const id = account.id;
    const countExp = expenses.filter((e) => e.accountId === id).length;
    const countInc = incomes.filter((i) => i.accountId === id).length;
    const countEntries = entries.filter((e) => e.accountId === id).length;
    const countTransfers = transfers.filter(
      (t) => t.fromAccountId === id || t.toAccountId === id
    ).length;
    const countPayments = payments.filter(
      (p) => p.fromAccountId === id || p.toAccountId === id
    ).length;
    const total =
      countExp + countInc + countEntries + countTransfers + countPayments;
    return {
      total,
      countExp,
      countInc,
      countEntries,
      countTransfers,
      countPayments,
    };
  }, [account, expenses, incomes, entries, transfers, payments]);

  const applySuggestedName = (
    nextInstitutionId: string,
    nextTypeName: string
  ) => {
    if (displayNameTouched) return;
    const nextTypeId = canonicalAccountTypeId(nextTypeName);
    setName(
      suggestedAccountDisplayName(
        getInstitutionById(nextInstitutionId),
        nextTypeId
      )
    );
  };

  const handleSave = async () => {
    if (!typeId) {
      toast.error("Please select an account type");
      return;
    }
    if (needsInstitution && !catalogInstitution && !isEditing) {
      toast.error("Select an institution from the list");
      return;
    }

    const trimmedName = name.trim() || suggestedName;
    if (!trimmedName) {
      toast.error("Display name is required");
      return;
    }

    // SPENDLY-801: the daily-interest job silently skips an account whose
    // rate is zero/blank or whose effective date is unset (it is not a bug,
    // it is the documented eligibility gate) — but saving a toggle that can
    // never actually credit anything with no feedback looks like a broken
    // feature. Block the save instead, same pattern as the checks above.
    if (isInterestEligible) {
      const interestError = savingsInterestToggleError(
        interestEnabled,
        annualInterestRate,
        interestEffectiveStartDate
      );
      if (interestError) {
        toast.error(interestError);
        return;
      }
    }

    setSaving(true);
    try {
      const parsedOpening = parseFloat(openingBalance) || 0;
      const parsedLimit = isCreditCard
        ? parseFloat(creditLimit) || 0
        : undefined;
      const parsedBillDay = isCreditCard
        ? (() => {
            const raw = billGenerationDay.trim();
            if (!raw) return isEditing ? account?.billGenerationDay : undefined;
            return Math.min(31, Math.max(1, parseInt(raw, 10) || 1));
          })()
        : undefined;
      // SPENDLY-801: omit entirely when the account isn't eligible, so a type
      // change never silently enables interest on a non-savings account.
      const interestExtras = isInterestEligible
        ? {
            interestEnabled,
            annualInterestRate: parseFloat(annualInterestRate) || 0,
            interestEffectiveStartDate: interestEffectiveStartDate.trim() || "",
          }
        : {};

      const trimmedBaseline = balanceAsOfDate.trim();
      const last4 = normalizeLast4(accountNumber);
      const parsedDenominations = isCash
        ? Object.fromEntries(
            CASH_DENOMINATIONS.map(
              (d): [string, number] => [String(d), Number(denominations[String(d)]) || 0]
            ).filter(([, count]) => count > 0)
          )
        : undefined;
      const extras: Partial<Account> & { balanceAsOfDate?: string | null } = {
        openingBalance: parsedOpening,
        balanceAsOfDate: trimmedBaseline || null,
        last4,
        accountNumber: last4,
        institutionId: catalogInstitution?.id || "",
        displayName: trimmedName,
        accountTypeId,
        creditLimit: parsedLimit,
        billGenerationDay: parsedBillDay,
        ...interestExtras,
        color,
        ...(parsedDenominations ? { cashDenominations: parsedDenominations } : {}),
        // SPENDLY-798: null clears a link; non-cards leave the fields alone.
        ...(isCreditCard
          ? {
              autopayFromAccountId: autopayFrom || null,
              autopayAmountMode: autopayFrom ? autopayMode : null,
              autopayLeadDays: autopayFrom ? autopayLeadDays : null,
            }
          : {}),
      };

      if (isEditing && account?.id) {
        await updateAccount(account.id, {
          name: trimmedName,
          typeId,
          ...extras,
        });
        toast.success("Account updated");
      } else {
        await addAccount(trimmedName, typeId, extras);
        toast.success("Account created");
      }
      onClose();
    } catch (err) {
      logError("editAccountModal.saveAccount", err);
      toast.error("Failed to save account");
    } finally {
      setSaving(false);
    }
  };

  const handleRebuild = async () => {
    if (!account?.id || !user?.uid) return;
    try {
      setSaving(true);
      const res = await rebuildFinancialSummaries(user.uid, account.id, "apply");
      if (res.hasVariance) {
        toast.success("Summaries rebuilt successfully. Mismatches corrected.");
      } else {
        toast.success("Summaries are already healthy! No action needed.");
      }
    } catch (err: any) {
      logError(err, "rebuild_summaries");
      toast.error("Failed to rebuild summaries");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = () => {
    if (!account?.id) return;

    if (linkedStats.total > 0) {
      appDialog.alert(
        "Cannot Delete Account",
        `This account has ${linkedStats.total} linked record(s) (${linkedStats.countExp} expenses, ${linkedStats.countInc} incomes, ${linkedStats.countTransfers} transfers, ${linkedStats.countPayments} payments). Please reassign or delete these records before removing the account.`,
        [{ text: "OK" }]
      );
      return;
    }

    appDialog.alert(
      "Delete Account",
      `Are you sure you want to delete "${account.name}"? This action cannot be undone.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: async () => {
            try {
              await deleteAccount(account.id);
              toast.success("Account deleted");
              onClose();
            } catch (err) {
              logError("editAccountModal.deleteAccount", err);
              toast.error("Failed to delete account");
            }
          },
        },
      ]
    );
  };

  return (
    <Modal
      density="compact"
      isOpen={isOpen}
      onClose={onClose}
      title={isEditing ? "Edit Account" : "Add Account"}
      // SPENDLY-552: 6a form pattern, the submit is pinned below the body.
      // Same handler, same disabled condition, same label as before.
      footer={
        <SheetActions
          primary={{
            label: saving
              ? "Saving..."
              : isEditing
                ? "Update Account"
                : "Create Account",
            onPress: handleSave,
            disabled: saving,
          }}
        />
      }
    >
      <ScrollView
        contentContainerStyle={{ gap: 16, paddingBottom: 24 }}
        keyboardShouldPersistTaps="handled"
      >
        <View style={{ gap: 6 }}>
          <Text
            style={[
              styles.label,
              { color: theme.colors.foreground, fontSize: theme.typography.sm },
            ]}
          >
            Account Type *
          </Text>
          <View style={[{ gap: 8 }, styles.chipWrap]}>
            {accountTypes.map((t) => {
              const isSelected = typeId === t.id;
              const Icon = getAccountTypeIcon(matchCatalogEntry(t.name).iconName);
              return (
                <Pressable
                  key={t.id}
                  onPress={() => {
                    haptic.selection().catch(() => undefined);
                    setTypeId(t.id);
                    const nextTypeId = canonicalAccountTypeId(t.name);
                    if (!requiresCatalogInstitution(nextTypeId)) {
                      setInstitutionId("");
                    }
                    applySuggestedName(
                      requiresCatalogInstitution(nextTypeId)
                        ? institutionId
                        : "",
                      t.name
                    );
                  }}
                  style={[
                    styles.typePill,
                    {
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 6,
                      backgroundColor: isSelected
                        ? theme.colors.primary
                        : surfaces.control,
                      borderColor: isSelected
                        ? theme.colors.primary
                        : theme.colors.border,
                    },
                  ]}
                >
                  <Icon
                    size={14}
                    color={
                      isSelected
                        ? theme.colors.primaryForeground
                        : theme.colors.foreground
                    }
                  />
                  <Text
                    style={[
                      styles.typePillText,
                      {
                        color: isSelected
                          ? theme.colors.primaryForeground
                          : theme.colors.foreground,
                        fontSize: theme.typography.xs,
                      },
                    ]}
                  >
                    {t.name}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        {needsInstitution ? (
          <InstitutionSearchField
            selectedId={institutionId}
            required
            onSelect={(institution) => {
              const nextId = institution?.id ?? "";
              setInstitutionId(nextId);
              applySuggestedName(nextId, selectedTypeName);
            }}
          />
        ) : null}

        {accountTypeId !== "cash" ? (
          <Input
            label="Card / account number"
            value={accountNumber}
            onChangeText={(value) => setAccountNumber(value.replace(/\D/g, ""))}
            onBlur={() => {
              setAccountNumber((prev) => normalizeLast4(prev) || prev);
            }}
            placeholder="Last 4, or paste the full number"
            keyboardType="number-pad"
            helperText="Only the last 4 digits are saved."
          />
        ) : null}

        <View style={{ gap: 6 }}>
          <Text
            style={[
              styles.label,
              { color: theme.colors.foreground, fontSize: theme.typography.sm },
            ]}
          >
            Opening Balance
          </Text>
          <Input
            leadingIcon={<CurrencyPrefix />}
            value={openingBalance}
            onChangeText={setOpeningBalance}
            keyboardType="decimal-pad"
            placeholder="0.00"
          />
        </View>

        <View style={{ gap: 6 }}>
          <Text
            style={[
              styles.label,
              { color: theme.colors.foreground, fontSize: theme.typography.sm },
            ]}
          >
            Balance As Of Date
          </Text>
          <DateField
            value={balanceAsOfDate}
            onChange={setBalanceAsOfDate}
            clearable
            placeholder="Not set"
            accessibilityLabel="Balance as of date"
            helperText="Leave blank to keep every past transaction. Only set this if the opening balance is a bank snapshot from that date."
          />
        </View>

        {isCreditCard ? (
          <View style={[styles.creditCardBox, { borderColor: theme.colors.border }]}>
            <View style={styles.creditHeader}>
              <CreditCard size={18} color={theme.colors.primary} />
              <Text
                style={{
                  fontWeight: "700",
                  fontSize: theme.typography.sm,
                  color: theme.colors.foreground,
                }}
              >
                Credit Card Settings
              </Text>
            </View>

            <View style={{ gap: 6 }}>
              <Text
                style={[
                  styles.label,
                  {
                    color: theme.colors.foreground,
                    fontSize: theme.typography.xs,
                  },
                ]}
              >
                Credit Limit
              </Text>
              <Input
                leadingIcon={<CurrencyPrefix />}
                value={creditLimit}
                onChangeText={setCreditLimit}
                keyboardType="decimal-pad"
                placeholder="e.g. 150000"
              />
            </View>

            <View style={{ gap: 6 }}>
              <Text
                style={[
                  styles.label,
                  {
                    color: theme.colors.foreground,
                    fontSize: theme.typography.xs,
                  },
                ]}
              >
                Bill Generation Day of Month (1 - 31)
              </Text>
              <Input
                value={billGenerationDay}
                onChangeText={setBillGenerationDay}
                keyboardType="number-pad"
                placeholder="e.g. 21"
                helperText="Spend from the previous generation date through this date is billed. A 21st statement covers last month's 21st through this month's 21st."
              />
            </View>

            {/* SPENDLY-798: which account the card's autopay debits, for low-balance alerts. */}
            <View style={{ gap: 6 }}>
              <Text style={[styles.label, { color: theme.colors.foreground, fontSize: theme.typography.xs }]}>
                Autopay from
              </Text>
              <Text style={{ color: theme.colors.mutedForeground, fontSize: theme.typography.xs }}>
                If your bank pays this card automatically, pick that account. Spendly warns you when it may not cover the bill. It never pays anything itself.
              </Text>
              <ChipRow<string>
                options={[
                  { value: "", label: "No autopay" },
                  ...payingAccounts.map((a) => ({ value: a.id, label: a.displayName || a.name })),
                ]}
                selected={autopayFrom}
                onSelect={setAutopayFrom}
              />
            </View>
            {autopayFrom ? (
              <>
                <View style={{ gap: 6 }}>
                  <Text style={[styles.label, { color: theme.colors.foreground, fontSize: theme.typography.xs }]}>
                    Autopay pays
                  </Text>
                  <ChipRow<AutopayAmountMode>
                    options={[
                      { value: "total", label: "Total due" },
                      { value: "minimum", label: "Minimum due" },
                    ]}
                    selected={autopayMode}
                    onSelect={setAutopayMode}
                  />
                </View>
                <LeadDaysChips
                  label="Low-balance alert"
                  helper="Days before the due date to start warning you if that account can't cover it."
                  value={autopayLeadDays}
                  defaultLeadDays={settings.lowBalanceAlerts.defaultLeadDays}
                  onChange={setAutopayLeadDays}
                />
              </>
            ) : null}
          </View>
        ) : null}

        {isCash ? (
          <View style={[styles.creditCardBox, { borderColor: theme.colors.border }]}>
            <View style={styles.creditHeader}>
              <Banknote size={18} color={theme.colors.primary} />
              <Text
                style={{
                  fontWeight: "700",
                  fontSize: theme.typography.sm,
                  color: theme.colors.foreground,
                }}
              >
                Cash Denominations
              </Text>
            </View>

            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
              {CASH_DENOMINATIONS.map((d) => (
                <View key={d} style={{ width: "30%", gap: 4 }}>
                  <Text
                    style={[
                      styles.label,
                      {
                        color: theme.colors.foreground,
                        fontSize: theme.typography.xs,
                      },
                    ]}
                  >
                    {`₹${d}`}
                  </Text>
                  <Input
                    value={denominations[String(d)] ?? ""}
                    onChangeText={(value) =>
                      setDenominations((prev) => ({
                        ...prev,
                        [String(d)]: value.replace(/\D/g, ""),
                      }))
                    }
                    keyboardType="number-pad"
                    placeholder="0"
                    accessibilityLabel={`Number of ₹${d} notes`}
                  />
                </View>
              ))}
            </View>

            {denominationHasEntries ? (
              <Text
                style={{
                  color: denominationMismatch
                    ? theme.colors.destructive
                    : theme.colors.mutedForeground,
                  fontSize: theme.typography.xs,
                  fontWeight: denominationMismatch ? "700" : "400",
                }}
              >
                {`Counted total: ₹${denominationTotal.toLocaleString("en-IN")}`}
                {denominationMismatch
                  ? ` — doesn't match the account balance (₹${denominationBalance.toLocaleString("en-IN")}). This won't block saving.`
                  : ""}
              </Text>
            ) : null}
          </View>
        ) : null}

        {isInterestEligible ? (
          <View style={[styles.creditCardBox, { borderColor: theme.colors.border }]}>
            <View style={styles.creditHeader}>
              <PiggyBank size={18} color={theme.colors.primary} />
              <Text
                style={{
                  fontWeight: "700",
                  fontSize: theme.typography.sm,
                  color: theme.colors.foreground,
                }}
              >
                Interest Settings
              </Text>
            </View>

            <RowSwitch
              label="Daily interest crediting"
              description="Spendly posts an estimated daily credit based on the rate below. This is never a bank-confirmed rate — check your passbook or statement for the real figure."
              value={interestEnabled}
              onValueChange={setInterestEnabled}
            />

            {interestEnabled ? (
              <>
                <View style={{ gap: 6 }}>
                  <Text
                    style={[
                      styles.label,
                      { color: theme.colors.foreground, fontSize: theme.typography.xs },
                    ]}
                  >
                    Annual Interest Rate (%)
                  </Text>
                  <Input
                    value={annualInterestRate}
                    onChangeText={setAnnualInterestRate}
                    keyboardType="decimal-pad"
                    placeholder="e.g. 6"
                  />
                </View>

                <View style={{ gap: 6 }}>
                  <Text
                    style={[
                      styles.label,
                      { color: theme.colors.foreground, fontSize: theme.typography.xs },
                    ]}
                  >
                    Effective From
                  </Text>
                  <DateField
                    value={interestEffectiveStartDate}
                    onChange={setInterestEffectiveStartDate}
                    placeholder="Not set"
                    accessibilityLabel="Interest effective start date"
                    helperText="No interest accrues before this date."
                  />
                </View>
              </>
            ) : null}
          </View>
        ) : null}

        <View style={{ gap: 6 }}>
          <Text
            style={[
              styles.label,
              { color: theme.colors.foreground, fontSize: theme.typography.sm },
            ]}
          >
            Display Name
          </Text>
          <Input
            value={name}
            onChangeText={(value) => {
              setDisplayNameTouched(true);
              setName(value);
            }}
            placeholder={suggestedName || "e.g. Super Money Credit Card"}
          />
          <Text
            style={{
              color: theme.colors.mutedForeground,
              fontSize: theme.typography.xs,
            }}
          >
            Optional. Separate from institution identity. Defaults to Institution +
            Account Type.
          </Text>
        </View>

        <View style={{ gap: 8 }}>
          <Text
            style={[
              styles.label,
              { color: theme.colors.foreground, fontSize: theme.typography.sm },
            ]}
          >
            Account Color Tag
          </Text>
          <View style={styles.colorPalette}>
            {ACCOUNT_COLORS.map((c) => {
              const isSelected = color === c;
              return (
                <Pressable
                  key={c}
                  onPress={() => setColor(c)}
                  style={[
                    styles.colorDot,
                    { backgroundColor: c },
                    isSelected && [styles.colorDotSelected, { borderColor: theme.colors.card }],
                  ]}
                >
                  {isSelected ? <Check size={14} color={ACCOUNT_COLOR_INK} /> : null}
                </Pressable>
              );
            })}
          </View>
        </View>

        <View style={{ gap: 10, marginTop: 8 }}>
          {isEditing ? (
            <Button
              variant="outline"
              onPress={handleRebuild}
              disabled={saving}
            >
              Reconcile Summaries
            </Button>
          ) : null}

          {isEditing ? (
            <Button
              variant="destructive"
              onPress={handleDelete}
              disabled={saving}
            >
              Delete Account
            </Button>
          ) : null}
        </View>
      </ScrollView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  // Account/option chips wrap instead of scrolling sideways: on a phone a
  // strip cut chips at the sheet edge and could hide the selected one.
  chipWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
  },
  label: {
    fontWeight: "700",
  },
  typePill: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: 1,
  },
  typePillText: {
    fontWeight: "700",
  },
  creditCardBox: {
    padding: 14,
    borderRadius: 16,
    borderWidth: 1,
    gap: 12,
    marginTop: 4,
  },
  creditHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  colorPalette: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
  },
  colorDot: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  colorDotSelected: {
    transform: [{ scale: 1.15 }],
    borderWidth: 2,
  },
});
