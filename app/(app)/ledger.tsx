import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useRouter, useLocalSearchParams } from "expo-router";
import { Calendar, Download, Wallet } from "lucide-react-native";

import { AccountsList } from "@/components/accounts/AccountsList";
import { CardsList } from "@/components/accounts/CardsList";
import { CreditCardBillsList } from "@/components/creditCardBills/CreditCardBillsList";
import { BorrowingsList } from "@/components/borrowings/BorrowingsList";
import { ReceivablesList } from "@/components/receivables/ReceivablesList";
import { GroupFundsList } from "@/components/groupFunds/GroupFundsList";
import { TaxCenterHub } from "@/components/tax/TaxCenterHub";
import { useTaxCenterFlag } from "@/hooks/useTaxCenterEnabled";
import { SubscriptionsList } from "@/components/subscriptions/SubscriptionsList";
import { EmptyState } from "@/components/common/EmptyState";
import { ErrorState } from "@/components/common/ErrorState";
import { DashboardSkeleton } from "@/components/dashboard/DashboardSkeleton";
import { AccountActivityFilterModal } from "@/components/accounts/AccountActivityFilterModal";
import {
  TransactionFilters,
  type ActivityFilter,
  type AccountActivityFilterField,
} from "@/components/accounts/TransactionFilters";
import { ExpenseList } from "@/components/ExpenseList";
import { ReadModelFreshnessBadge } from "@/components/common/ReadModelFreshnessBadge";
import { useReadModelFreshness } from "@/hooks/useReadModelFreshness";
import { versionMillis } from "@/shared/utils/readModelOverlay";
import { journalMatchFromFilters } from "@/shared/utils/journalReadModelMatch";
import { JournalPeriodSummary } from "@/components/ledger/JournalPeriodSummary";
import { LedgerAuditList } from "@/components/ledger/LedgerAuditList";
import { LedgerHealthReport } from "@/components/ledger/LedgerHealthReport";
import {
  JournalReportWorkspace,
  type JournalExportFormat,
} from "@/components/ledger/JournalReportWorkspace";
import { AllSectionsSheet } from "@/components/ledger/AllSectionsSheet";
import { LedgerSectionTabs } from "@/components/ledger/LedgerSectionTabs";
import { PageHeader } from "@/components/layout/PageHeader";
import { PageListStateScroll } from "@/components/layout/PageListStateScroll";
import { PageShell } from "@/components/layout/PageShell";
import { ReceiptPhotosGallery } from "@/components/expense/ReceiptPhotosGallery";
import { Button } from "@/components/ui/Button";
import { Chip } from "@/components/ui/Chip";
import { useAccounts } from "@/hooks/useAccounts";
import { useAccountTypes } from "@/hooks/useAccountTypes";
import { useExpenses } from "@/hooks/useExpenses";
import { useIncomes } from "@/hooks/useIncomes";
import { useLedgerPagination } from "@/hooks/useLedgerPagination";
import { useLedgerState, type LedgerTab } from "@/providers/LedgerStateProvider";
import { useModals } from "@/providers/ModalProvider";
import { useSettings } from "@/providers/SettingsProvider";
import {
  LEDGER_HUB_TAB_IDS,
  resolveLegacyLedgerTabRoute,
} from "@/shared/config/navigation";
import { currentMonthKey } from "@/shared/utils/dates";
import {
  createEmptyAccountActivityFilters,
  type AccountActivityFilters,
} from "@/shared/utils/accountActivityFilters";
import { applyAccountActivityFilters } from "@/shared/utils/accountActivityFilters";
import { searchAccountActivities } from "@/shared/utils/accountActivitySearch";
import { buildJournalRecords, type JournalScope } from "@/shared/utils/journalActivities";
import { resolveJournalDateScope } from "@/shared/utils/journalDateScope";
import { planJournalMonthLoad } from "@/shared/utils/journalMonthLoad";
import {
  runJournalFilterPipeline,
  withJournalDateScope,
} from "@/shared/utils/journalFilterPipeline";
import type { JournalPeriodGranularity } from "@/shared/utils/journalPeriodSummary";
import { journalCashFlowById } from "@/shared/utils/journalRunningBalance";
import {
  journalRefreshAction,
  journalScopeLabel,
} from "@/shared/utils/journalRefresh";
import type { LedgerAuditSubject } from "@/shared/utils/ledgerAudit";
import { describeAccountActivityFilters } from "@/shared/utils/accountActivityFilterLabels";
import { buildJournalReport } from "@/shared/utils/journalReport";
import {
  exportJournalReportCsv,
  exportJournalReportPdf,
} from "@/services/ledger/journalReportDelivery";
import { useDisplayCurrency } from "@/hooks/useDisplayCurrency";
import { useSystemSettings } from "@/providers/SystemSettingsProvider";
import { appDialog } from "@/lib/appDialog";
import { friendlyErrorMessage, logError } from "@/lib/errors";
import { toast } from "@/lib/toast";
import { useTheme } from "@/theme/ThemeProvider";

/**
 * SPENDLY-112 — the Audit sub-tab holds two different questions. The trail
 * answers "what changed"; the checks answer "what is wrong now".
 */
/** Above this many rows, laying out a PDF is slow enough to ask first. */
const LARGE_PDF_ROWS = 5000;

const AUDIT_VIEWS = [
  { id: "checks", label: "Checks" },
  { id: "trail", label: "Trail" },
] as const;

export default function LedgerScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ tab?: string; fy?: string }>();
  const { theme } = useTheme();
  const { settings } = useSettings();
  const {
    setIsAddExpenseOpen,
    globalMonth,
    setIsMonthDrawerOpen,
    setEditingExpense,
    setEditingIncome,
  } = useModals();
  const {
    ledgerTab,
    setLedgerTab,
    expensesTab,
    setExpensesTab,
    query,
    setQuery,
    journalFilters,
    setJournalFilters,
    showFilters,
    setShowFilters,
  } = useLedgerState();

  const {
    expenses,
    loading: expensesLoading,
    complete: expensesComplete,
    error: expensesError,
    retry: retryExpenses,
    monthsLoaded: expenseMonthsLoaded,
    loadMonth: loadExpensesForMonth,
    loadMatching: loadMatchingExpenses,
  } = useExpenses();
  const {
    incomes,
    loading: incomesLoading,
    complete: incomesComplete,
    error: incomesError,
    retry: retryIncomes,
    monthsLoaded: incomeMonthsLoaded,
    loadMonth: loadIncomesForMonth,
    loadMatching: loadMatchingIncomes,
  } = useIncomes();
  // SPENDLY-511: null (renders nothing) unless the Journal reads the read model.
  const newestLocalWriteMs = useMemo(() => {
    let newest: number | null = null;
    for (const row of [...expenses, ...incomes]) {
      const ms = versionMillis(row as { updatedAt?: unknown; createdAt?: unknown });
      if (ms !== null && (newest === null || ms > newest)) newest = ms;
    }
    return newest;
  }, [expenses, incomes]);
  const journalFreshness = useReadModelFreshness("journal", ["expenses", "incomes"], newestLocalWriteMs);
  const { accounts } = useAccounts();
  const {
    hasMore: hasMoreLedger,
    isFetchingMore: isFetchingMoreLedger,
    loadMore: loadMoreLedger,
    hasMoreIncomes,
    isFetchingMoreIncomes,
    loadMoreIncomes,
  } = useLedgerPagination();
  // SPENDLY-111: the type name is what tells a credit card from a bank, so a
  // card purchase is never counted as cash leaving an account.
  const { accountTypes } = useAccountTypes();
  const displayCurrency = useDisplayCurrency();
  const { settings: systemSettings } = useSystemSettings();
  // SPENDLY-733: the Tax & ITR section exists only while the tax center is on.
  const { enabled: taxCenter, loading: taxCenterLoading } = useTaxCenterFlag();

  useEffect(() => {
    const remapped = resolveLegacyLedgerTabRoute(params.tab);
    if (remapped) {
      router.replace(remapped as never);
      return;
    }
    if (
      params.tab &&
      (LEDGER_HUB_TAB_IDS as readonly string[]).includes(params.tab)
    ) {
      setLedgerTab(params.tab as LedgerTab);
    }
  }, [params.tab, router, setLedgerTab]);

  // With the tax center off (or turned off), never leave the hub on an empty section.
  useEffect(() => {
    if (ledgerTab === "tax" && !taxCenter && !taxCenterLoading) setLedgerTab("expenses");
  }, [ledgerTab, taxCenter, taxCenterLoading, setLedgerTab]);

  const [refreshing, setRefreshing] = useState(false);
  // SPENDLY-585: the listeners are live, so a healthy refresh has nothing
  // newer to fetch; re-subscribing would re-read every finance collection.
  const handleRefresh = () => {
    if (journalRefreshAction({ hasError: !!(expensesError || incomesError) }) === "none") return;
    setRefreshing(true);
    retryExpenses();
  };

  useEffect(() => {
    if (!expensesLoading && !incomesLoading) {
      setRefreshing(false);
    }
  }, [expensesLoading, incomesLoading]);

  const activeMonth = globalMonth || currentMonthKey(settings.timezone);
  const [debouncedQuery, setDebouncedQuery] = useState(query);

  useEffect(() => {
    const timeoutId = setTimeout(() => setDebouncedQuery(query), 150);
    return () => clearTimeout(timeoutId);
  }, [query]);

  // Which canonical rows this sub-tab shows. `audit` and `data` are untouched
  // by SPENDLY-109 — the audit workspace belongs to SPENDLY-112.
  const journalScope: JournalScope =
    expensesTab === "income" ? "incomes" : "all";

  // The Journal contains no transfer rows by construction (one record per
  // expense and per income, nothing else), so offering a Transfers chip that
  // can only ever read zero would be misleading.
  const availableKinds: ActivityFilter[] = useMemo(
    () =>
      expensesTab === "income"
        ? []
        : (["all", "income", "expense"] as ActivityFilter[]),
    [expensesTab]
  );

  const [periodGranularity, setPeriodGranularity] =
    useState<JournalPeriodGranularity>("month");

  // SPENDLY-112 — which half of the Audit workspace is showing. Local to the
  // screen rather than the provider: unlike the sub-tab itself, there is
  // nothing here worth preserving across a hop to another hub tab.
  const [auditView, setAuditView] = useState<"checks" | "trail">("checks");

  const [showAllSections, setShowAllSections] = useState(false);

  /**
   * SPENDLY-112 — take the user from a finding to the transaction it is about.
   *
   * The Journal's search already matches raw document ids
   * (`accountActivitySearch.ts`), so this needs no change to `ExpenseList`.
   * The date range is not optional: without it the month pill would hide any
   * finding outside the selected month, which is most of them. A range
   * overrides the month by design (`resolveJournalDateScope`).
   */
  const handleShowInJournal = useCallback(
    (subject: LedgerAuditSubject) => {
      setJournalFilters({
        ...createEmptyAccountActivityFilters(),
        fromDate: subject.date ?? "",
        toDate: subject.date ?? "",
      });
      setQuery(subject.id);
      setExpensesTab("history");
    },
    [setJournalFilters, setQuery, setExpensesTab]
  );

  // One memo over the pure pipeline, so what ships is what the tests cover.
  const journal = useMemo(
    () =>
      runJournalFilterPipeline({
        expenses,
        incomes,
        accounts,
        accountTypes,
        query: debouncedQuery,
        filters: journalFilters,
        monthKey: activeMonth,
        scope: journalScope,
        granularity: periodGranularity,
        firstDayOfWeek: settings.firstDayOfWeek,
      }),
    [
      expenses,
      incomes,
      accounts,
      accountTypes,
      debouncedQuery,
      journalFilters,
      activeMonth,
      journalScope,
      periodGranularity,
      settings.firstDayOfWeek,
    ]
  );

  const filteredExpenses = journal.rows.expenses;
  const filteredIncomes = journal.rows.incomes;

  // The income sub-tab reads only incomes, so it must not wait on expenses.
  const ledgerComplete =
    expensesTab === "income"
      ? incomesComplete
      : expensesComplete && incomesComplete;

  // `journal.records` is every canonical row already loaded for this sub-tab
  // (before the month/range filter narrows it down), so its oldest `date`
  // tells us how far back the pages in hand actually reach.
  const oldestLoadedRecordDate = useMemo(() => {
    let min: string | null = null;
    for (const record of journal.records) {
      const date = record.activity.date;
      if (!min || date < min) min = date;
    }
    return min;
  }, [journal.records]);

  // SPENDLY-748: a past month is loaded on demand with one month-scoped
  // query per collection (cached for the session), instead of trusting the
  // createdAt-ordered window to reach it. The current month keeps the window.
  const monthPlan = planJournalMonthLoad({
    scope: journal.dateScope,
    currentMonthKey: currentMonthKey(settings.timezone),
    ledgerComplete,
    oldestLoadedDate: oldestLoadedRecordDate,
    needsExpenses: expensesTab !== "income",
    expenseMonthsLoaded,
    incomeMonthsLoaded,
  });
  const periodSummaryComplete = monthPlan.periodComplete;
  const { loadExpensesMonth, loadIncomesMonth } = monthPlan;

  const [monthLoad, setMonthLoad] = useState<{ monthKey: string; status: "loading" | "error" } | null>(null);
  const [monthRetry, setMonthRetry] = useState(0);
  useEffect(() => {
    const monthKey = loadExpensesMonth ?? loadIncomesMonth;
    if (!monthKey) {
      setMonthLoad(null);
      return;
    }
    let cancelled = false;
    setMonthLoad({ monthKey, status: "loading" });
    void Promise.all([
      loadIncomesMonth ? loadIncomesForMonth(loadIncomesMonth) : true,
      loadExpensesMonth ? loadExpensesForMonth(loadExpensesMonth) : true,
    ]).then((results) => {
      if (cancelled) return;
      setMonthLoad(results.every(Boolean) ? null : { monthKey, status: "error" });
    });
    return () => {
      cancelled = true;
    };
  }, [loadExpensesMonth, loadIncomesMonth, monthRetry, loadIncomesForMonth, loadExpensesForMonth]);
  const monthLoading = monthLoad?.status === "loading";
  const monthFailed = monthLoad?.status === "error";

  // SPENDLY-512: with the Journal on the read model (`supabase` mode), a
  // category / account / amount filter fetches every matching row, so the
  // filtered list is complete without paging all history. In `firestore`
  // mode (the default) the loaders are no-ops and nothing changes.
  const filterMatch = useMemo(
    () =>
      journalMatchFromFilters(
        journalFilters,
        { fromDate: journal.dateScope.fromDate, toDate: journal.dateScope.toDate },
        accounts
      ),
    [journalFilters, journal.dateScope.fromDate, journal.dateScope.toDate, accounts]
  );
  useEffect(() => {
    if (ledgerComplete || periodSummaryComplete || !filterMatch) return;
    const timer = setTimeout(() => {
      if (expensesTab !== "income") void loadMatchingExpenses(filterMatch);
      // Incomes have no category: a category filter never shows one.
      if (!filterMatch.categories) void loadMatchingIncomes(filterMatch);
    }, 400);
    return () => clearTimeout(timer);
  }, [ledgerComplete, periodSummaryComplete, filterMatch, expensesTab, loadMatchingExpenses, loadMatchingIncomes]);

  const hasNarrowedView =
    journal.activeFilterCount > 0 || debouncedQuery.trim().length > 0;

  // SPENDLY-748: a month with nothing in it (or still loading) says so,
  // instead of the first-run "No Expenses Yet" prompt.
  const periodLabel = journal.dateScope.monthOverridden ? "this range" : journal.dateScope.monthKey;
  const hasAnyLedgerRows = expenses.length > 0 || incomes.length > 0;
  const periodEmptyState =
    journal.filtered.length > 0 || !hasAnyLedgerRows ? undefined : monthLoading ? (
      <EmptyState
        illustration="general"
        title={`Loading ${periodLabel}`}
        description={
          journal.dateScope.monthOverridden
            ? "Fetching transactions for this range."
            : "Fetching this month's transactions."
        }
      />
    ) : monthFailed ? (
      <EmptyState
        illustration="general"
        title={`Couldn't load ${periodLabel}`}
        description="Check your connection and try again."
        primaryAction={{ label: "Retry", onPress: () => setMonthRetry((n) => n + 1) }}
      />
    ) : periodSummaryComplete ? (
      <EmptyState
        illustration="general"
        title={`No transactions in ${periodLabel}`}
        description={
          journal.dateScope.monthOverridden
            ? "Nothing was recorded in this range. Adjust the date filters to see activity."
            : "Nothing was recorded in this period. Pick another month to see its activity."
        }
      />
    ) : (
      <EmptyState
        illustration="general"
        title={`Nothing loaded for ${periodLabel} yet`}
        description="Scroll down to load older history."
      />
    );

  // SPENDLY-111: ExpenseList's own Spent/Income/Net card is superseded by
  // JournalPeriodSummary, which is rounded, scoped to the rows actually in
  // view, and refuses to render at all while the ledger is truncated. Showing
  // both would put two different Spent figures on one screen.

  const cashFlowById = useMemo(
    () => journalCashFlowById(journal.runningBalance),
    [journal.runningBalance]
  );

  // A kind carried over from another sub-tab can leave the list permanently
  // empty with no visible cause, so drop it when it is no longer offered.
  useEffect(() => {
    if (
      journalFilters.kind !== "all" &&
      !availableKinds.includes(journalFilters.kind)
    ) {
      setJournalFilters((previous) => ({ ...previous, kind: "all" }));
    }
  }, [availableKinds, journalFilters.kind, setJournalFilters]);

  const handleRemoveFilter = useCallback(
    (field: AccountActivityFilterField, value?: string) => {
      setJournalFilters((previous) => {
        switch (field) {
          case "kind":
            return { ...previous, kind: "all" };
          case "fromDate":
            return { ...previous, fromDate: "" };
          case "toDate":
            return { ...previous, toDate: "" };
          case "minAmount":
            return { ...previous, minAmount: "" };
          case "maxAmount":
            return { ...previous, maxAmount: "" };
          default:
            if (value === undefined) return previous;
            return {
              ...previous,
              [field]: (previous[field] as string[]).filter(
                (entry) => entry !== value
              ),
            };
        }
      });
    },
    [setJournalFilters]
  );

  const clearJournalFilters = useCallback(() => {
    setJournalFilters(createEmptyAccountActivityFilters());
    setQuery("");
  }, [setJournalFilters, setQuery]);

  /* ---- SPENDLY-113: reports and export ------------------------------- */

  const [exportBusy, setExportBusy] = useState<JournalExportFormat | null>(null);

  /**
   * A stamp captured on arrival so the memo below stays pure. The file gets a
   * fresh one at the moment of export, not the moment the tab was opened.
   */
  const [reportStamp, setReportStamp] = useState(() => new Date().toISOString());
  useEffect(() => {
    if (expensesTab === "data") setReportStamp(new Date().toISOString());
  }, [expensesTab]);

  // Gated on the tab so a multi-thousand-row build does not run on every
  // keystroke over on History.
  const reportResult = useMemo(
    () =>
      expensesTab === "data"
        ? buildJournalReport({
            runningBalance: journal.runningBalance,
            totals: journal.totals,
            periods: journal.periods,
            dateScope: journal.dateScope,
            // The *raw* filters, not `effectiveFilters`: the latter has the
            // resolved month range injected, so the header would list the
            // period twice and disagree with the chips on the History tab.
            filters: journalFilters,
            query: debouncedQuery,
            scope: journalScope,
            currency: displayCurrency,
            timezone: settings.timezone,
            generatedAt: reportStamp,
            readiness: { expensesComplete, incomesComplete },
          })
        : undefined,
    [
      expensesTab,
      journal,
      journalFilters,
      debouncedQuery,
      journalScope,
      displayCurrency,
      settings.timezone,
      reportStamp,
      expensesComplete,
      incomesComplete,
    ]
  );

  const reportFilterChips = useMemo(
    () => describeAccountActivityFilters(journalFilters),
    [journalFilters]
  );

  const handleExport = useCallback(
    async (format: JournalExportFormat) => {
      if (!systemSettings.allowDataExport) {
        appDialog.alert(
          "Export is turned off",
          "Data export is disabled for this account."
        );
        return;
      }

      // Rebuilt rather than reused, so the file's stamp is the moment of
      // export. It also re-runs the readiness gate against the latest flags.
      const fresh = buildJournalReport({
        runningBalance: journal.runningBalance,
        totals: journal.totals,
        periods: journal.periods,
        dateScope: journal.dateScope,
        filters: journalFilters,
        query: debouncedQuery,
        scope: journalScope,
        currency: displayCurrency,
        timezone: settings.timezone,
        generatedAt: new Date().toISOString(),
        readiness: { expensesComplete, incomesComplete },
      });

      if (fresh.status !== "ready") {
        appDialog.alert(
          "Still loading your full history",
          "Exports stay paused until the rest of your transactions load, so a file can never be missing rows."
        );
        return;
      }

      const run = async () => {
        setExportBusy(format);
        try {
          if (format === "csv") await exportJournalReportCsv(fresh.report);
          else await exportJournalReportPdf(fresh.report);
        } catch (error) {
          logError("journalReport.export", error, {
            format,
            rowCount: fresh.report.rowCount,
          });
          toast.error(friendlyErrorMessage(error));
        } finally {
          setExportBusy(null);
        }
        // No success toast: the share sheet resolving does not mean the user
        // saved anything.
      };

      // Laying out a very large PDF is the one path that can stall for seconds
      // with no way to cancel, so it asks first.
      if (format === "pdf" && fresh.report.rowCount > LARGE_PDF_ROWS) {
        appDialog.alert(
          "Large report",
          `This will lay out ${fresh.report.rowCount} transactions and may take a few seconds.`,
          [
            { text: "Cancel", style: "cancel" },
            { text: "Continue", onPress: () => void run() },
          ]
        );
        return;
      }

      await run();
    },
    [
      systemSettings.allowDataExport,
      journal,
      journalFilters,
      debouncedQuery,
      journalScope,
      displayCurrency,
      settings.timezone,
      expensesComplete,
      incomesComplete,
    ]
  );

  // The sheet's live count must re-resolve the scope from the *draft*, because
  // the draft's own dates decide whether the month is still in force.
  const getFilterResultCount = useCallback(
    (draft: AccountActivityFilters) => {
      const records = buildJournalRecords(expenses, incomes, accounts, {
        scope: journalScope,
      });
      const searched = searchAccountActivities(records, debouncedQuery);
      const scope = resolveJournalDateScope(activeMonth, draft);
      return applyAccountActivityFilters(
        searched,
        withJournalDateScope(draft, scope)
      ).length;
    },
    [expenses, incomes, accounts, debouncedQuery, activeMonth, journalScope]
  );

  const sectionCounts = useMemo(
    () => ({
      expenses: journal.records.length,
      accounts: accounts.length,
    }),
    [journal.records.length, accounts.length]
  );

  // Keep `?tab=` honest so a shared or restored link reopens the same section.
  const selectSection = useCallback(
    (next: LedgerTab) => {
      if (next === ledgerTab) return;
      setLedgerTab(next);
      router.setParams({ tab: next });
    },
    [ledgerTab, setLedgerTab, router]
  );

  // Search/filters belong to the two transaction lists only. `audit` is
  // SPENDLY-112's workspace and `data` is unrelated.
  const isFilterableTab =
    ledgerTab === "expenses" &&
    (expensesTab === "history" || expensesTab === "income");

  const isExpenseListTab =
    ledgerTab === "expenses" &&
    (expensesTab === "history" || expensesTab === "income" || expensesTab === "audit");
  const isBorrowingsTab = ledgerTab === "borrowings";

  const pageHeader = (
      <PageHeader
        title="Money"
        subtitle="Activity, accounts & bills"
        icon={<Wallet size={22} color={theme.colors.primary} />}
      />
  );

  // A fixed-height sibling of the header, never inside a list: six of the seven
  // sections hand scrolling to an inner FlashList, so a nav that grew vertically
  // or lived in a ScrollView would unbound those lists.
  const sectionNav = (
    <LedgerSectionTabs
      section={ledgerTab}
      onSelect={selectSection}
      onOpenAllSections={() => setShowAllSections(true)}
      counts={sectionCounts}
    />
  );

  const listHeaderNode = isFilterableTab ? (
    <>
      <ReadModelFreshnessBadge freshness={journalFreshness} />
      <TransactionFilters
        title="Journal"
        filters={journalFilters}
        searchQuery={query}
        onSearchChange={setQuery}
        totalCount={journal.periodCount}
        allCount={journal.kindCounts.all}
        incomeCount={journal.kindCounts.income}
        expenseCount={journal.kindCounts.expense}
        transferCount={journal.kindCounts.transfers}
        filteredCount={journal.filtered.length}
        activeFilterCount={journal.activeFilterCount}
        availableKinds={availableKinds}
        compact
        scopeLabel={journalScopeLabel({
          monthKey: activeMonth,
          monthOverridden: journal.dateScope.monthOverridden,
          periodComplete: periodSummaryComplete,
        })}
        onKindChange={(kind) =>
          setJournalFilters((previous) => ({ ...previous, kind }))
        }
        onOpenAdvanced={() => setShowFilters(true)}
        onRemoveFilter={handleRemoveFilter}
        onClearAll={clearJournalFilters}
        action={{
          accessibilityLabel: "Export these transactions",
          icon: (
            <Download size={16} color={theme.colors.mutedForeground} />
          ),
          onPress: () => setExpensesTab("data"),
        }}
      />

      <Chip
        label={
          journal.dateScope.monthOverridden
            ? `${activeMonth} · overridden`
            : activeMonth
        }
        onPress={() => {
          if (journal.dateScope.monthOverridden) {
            setJournalFilters((previous) => ({
              ...previous,
              fromDate: "",
              toDate: "",
            }));
            return;
          }
          setIsMonthDrawerOpen(true);
        }}
        haptic={false}
        style={[
          styles.monthPickerChip,
          journal.dateScope.monthOverridden && { opacity: 0.6 },
        ]}
        accessibilityLabel={
          journal.dateScope.monthOverridden
            ? `Month ${activeMonth} overridden by a date range. Tap to clear the range.`
            : `Change month, currently ${activeMonth}`
        }
        icon={() => <Calendar size={16} color={theme.colors.primary} />}
      />

      {journal.validationError ? (
        <Text
          style={[
            styles.noticeBody,
            { color: theme.colors.destructive },
          ]}
        >
          {journal.validationError}
        </Text>
      ) : null}

      {monthLoading ? (
        <View style={styles.monthStatus} accessibilityRole="progressbar" accessibilityLabel={`Loading ${monthLoad?.monthKey}`}>
          <ActivityIndicator size="small" color={theme.colors.primary} />
          <Text style={[styles.noticeBody, { color: theme.colors.mutedForeground }]}>
            Loading {monthLoad?.monthKey}…
          </Text>
        </View>
      ) : monthFailed ? (
        <View
          style={[
            styles.notice,
            { backgroundColor: theme.colors.card, borderColor: theme.colors.destructive },
          ]}
        >
          <Text style={[styles.noticeTitle, { color: theme.colors.foreground }]}>
            Couldn't load {monthLoad?.monthKey}
          </Text>
          <Text style={[styles.noticeBody, { color: theme.colors.mutedForeground }]}>
            Check your connection and try again.
          </Text>
          <View style={{ marginTop: 8, flexDirection: "row" }}>
            <Button size="sm" variant="outline" onPress={() => setMonthRetry((n) => n + 1)}>
              <Text style={{ fontSize: 13, fontWeight: "600", color: theme.colors.primary }}>Retry</Text>
            </Button>
          </View>
        </View>
      ) : null}
      <JournalPeriodSummary
        totals={journal.totals}
        periods={journal.periods}
        granularity={periodGranularity}
        onGranularityChange={setPeriodGranularity}
        netCashFlow={journal.runningBalance.netCashFlow}
        complete={periodSummaryComplete}
      />
    </>
  ) : null;

  return (
    <PageShell
      scrollable={!isExpenseListTab && !isBorrowingsTab}
      listOwnsBottomInset
      contentContainerStyle={styles.container}
    >
      {isBorrowingsTab ? (
        // Borrowings injects the chrome as its list header, so the nav has to
        // travel with it or it would vanish on this tab alone.
        <BorrowingsList
          listHeader={
            <>
              {pageHeader}
              {sectionNav}
            </>
          }
        />
      ) : (
        <>
      {pageHeader}
      {sectionNav}

      {/* Tab: Expenses (Journal) */}
      {ledgerTab === "expenses" && (
        <View style={[styles.sectionContainer, isExpenseListTab && { flex: 1 }]}>
          {/* Sub-tab pills */}
          <View style={styles.subTabsRow}>
            {(["history", "income", "audit", "data", "photos"] as const).map((sub) => (
              <Chip
                key={sub}
                size="sm"
                label={sub.charAt(0).toUpperCase() + sub.slice(1)}
                selected={expensesTab === sub}
                haptic={false}
                onPress={() => setExpensesTab(sub)}
                accessibilityRole="tab"
              />
            ))}
          </View>



          {expensesTab === "history" && (
            <View style={{ flex: 1 }}>
              {expensesLoading && filteredExpenses.length === 0 ? (
                <PageListStateScroll>
                  {listHeaderNode}
                  <View style={{ marginTop: 8 }}>
                    <DashboardSkeleton variant="section" rows={5} />
                  </View>
                </PageListStateScroll>
              ) : expensesError && expenses.length === 0 ? (
                <PageListStateScroll>
                  {listHeaderNode}
                  <ErrorState
                    title="Couldn't load your transactions"
                    description={expensesError.message}
                    onRetry={expensesError.retryable ? retryExpenses : undefined}
                  />
                </PageListStateScroll>
              ) : (
                <ExpenseList
                  listHeader={listHeaderNode}
                  emptyState={
                    hasNarrowedView && journal.filtered.length === 0 ? (
                      <EmptyState
                        illustration="general"
                        title={
                          ledgerComplete
                            ? "No transactions match"
                            : "No matches loaded yet"
                        }
                        description={
                          ledgerComplete
                            ? "Nothing in this view matches your search and filters. Try widening the date or amount range."
                            : "No matches in the transactions loaded so far — the rest of your history is still loading."
                        }
                        primaryAction={{
                          label: "Clear filters",
                          onPress: clearJournalFilters,
                        }}
                      />
                    ) : (
                      periodEmptyState
                    )
                  }
                  expenses={filteredExpenses}
                  incomes={filteredIncomes}
                  accounts={accounts}
                  showMonthSummary={false}
                  cashFlowById={ledgerComplete ? cashFlowById : undefined}
                  refreshing={refreshing}
                  onRefresh={handleRefresh}
                  onEndReached={() => {
                    // SPENDLY-490: a month that is already fully loaded has
                    // nothing older to show; paging on would only pull the
                    // rest of the ledger in for nothing.
                    if (periodSummaryComplete || monthLoading) return;
                    if (hasMoreLedger && !isFetchingMoreLedger) {
                      void loadMoreLedger("all");
                    }
                  }}
                  hasMore={hasMoreLedger}
                  isFetchingMore={isFetchingMoreLedger}
                  onLoadMore={() => {
                    void loadMoreLedger("all");
                  }}
                  onEditExpense={(exp) => {
                    setEditingExpense(exp);
                    setIsAddExpenseOpen(true);
                  }}
                  onEditIncome={(inc) => {
                    setEditingIncome(inc);
                    setIsAddExpenseOpen(true);
                  }}
                />
              )}
            </View>
          )}

          {expensesTab === "income" && (
            <View style={{ flex: 1 }}>
              {incomesLoading && filteredIncomes.length === 0 ? (
                <PageListStateScroll>
                  {listHeaderNode}
                  <View style={{ marginTop: 8 }}>
                    <DashboardSkeleton variant="section" rows={5} />
                  </View>
                </PageListStateScroll>
              ) : incomesError && incomes.length === 0 ? (
                <PageListStateScroll>
                  {listHeaderNode}
                  <ErrorState
                    title="Couldn't load your transactions"
                    description={incomesError.message}
                    onRetry={incomesError.retryable ? retryIncomes : undefined}
                  />
                </PageListStateScroll>
              ) : (
                <ExpenseList
                  listHeader={listHeaderNode}
                  emptyState={
                    hasNarrowedView && journal.filtered.length === 0 ? (
                      <EmptyState
                        illustration="general"
                        title={
                          ledgerComplete
                            ? "No transactions match"
                            : "No matches loaded yet"
                        }
                        description={
                          ledgerComplete
                            ? "Nothing in this view matches your search and filters. Try widening the date or amount range."
                            : "No matches in the transactions loaded so far — the rest of your history is still loading."
                        }
                        primaryAction={{
                          label: "Clear filters",
                          onPress: clearJournalFilters,
                        }}
                      />
                    ) : (
                      periodEmptyState
                    )
                  }
                  expenses={[]}
                  incomes={filteredIncomes}
                  accounts={accounts}
                  showMonthSummary={false}
                  cashFlowById={ledgerComplete ? cashFlowById : undefined}
                  refreshing={refreshing}
                  onRefresh={handleRefresh}
                  onEndReached={() => {
                    if (periodSummaryComplete || monthLoading) return;
                    if (hasMoreIncomes && !isFetchingMoreIncomes) {
                      void loadMoreIncomes();
                    }
                  }}
                  hasMore={hasMoreIncomes}
                  isFetchingMore={isFetchingMoreIncomes}
                  onLoadMore={() => {
                    void loadMoreIncomes();
                  }}
                  onEditIncome={(inc) => {
                    setEditingIncome(inc);
                    setIsAddExpenseOpen(true);
                  }}
                />
              )}
            </View>
          )}

          {expensesTab === "audit" ? (
            <View style={{ flex: 1, gap: 12 }}>
              <View style={styles.auditViewRow}>
                {AUDIT_VIEWS.map((view) => (
                  <Chip
                    key={view.id}
                    size="sm"
                    label={view.label}
                    selected={auditView === view.id}
                    haptic={false}
                    onPress={() => setAuditView(view.id)}
                  />
                ))}
              </View>
              <View style={{ flex: 1 }}>
                {auditView === "checks" ? (
                  <LedgerHealthReport onShowInJournal={handleShowInJournal} />
                ) : (
                  <LedgerAuditList />
                )}
              </View>
            </View>
          ) : null}

          {/* SPENDLY-803: every receipt photo on the loaded expenses. */}
          {expensesTab === "photos" && <ReceiptPhotosGallery />}

          {expensesTab === "data" && (
            <JournalReportWorkspace
              report={
                reportResult?.status === "ready" ? reportResult.report : undefined
              }
              filterChips={reportFilterChips}
              searchQuery={debouncedQuery.trim()}
              exportAllowed={systemSettings.allowDataExport}
              busy={exportBusy}
              onExport={(format) => void handleExport(format)}
              onEditFilters={() => setExpensesTab("history")}
              onClearFilters={clearJournalFilters}
            />
          )}
        </View>
      )}

      {/* Tab: Accounts */}
      {ledgerTab === "accounts" && <AccountsList />}

      {/* Tab: Cards */}
      {ledgerTab === "cards" && <CardsList />}

      {/* Tab: Credit Card Bills */}
      {ledgerTab === "ccBills" && <CreditCardBillsList />}

      {/* Tab: Receivables */}
      {ledgerTab === "receivables" && <ReceivablesList />}

      {/* Tab: Group Funds (SPENDLY-687) */}
      {ledgerTab === "groupFunds" && <GroupFundsList />}

      {/* Tab: Subscriptions */}
      {ledgerTab === "subscriptions" && <SubscriptionsList />}

      {/* Tab: Tax & ITR (SPENDLY-733) */}
      {ledgerTab === "tax" && taxCenter && (
        <TaxCenterHub initialFy={params.fy} onYearChange={(fy) => router.setParams({ fy })} />
      )}
        </>
      )}

      <AccountActivityFilterModal
        visible={isFilterableTab && showFilters}
        filters={journalFilters}
        options={journal.filterOptions}
        onClose={() => setShowFilters(false)}
        onApply={(next) => {
          setJournalFilters(next);
          setShowFilters(false);
        }}
        getResultCount={getFilterResultCount}
      />

      <AllSectionsSheet
        isOpen={showAllSections}
        onClose={() => setShowAllSections(false)}
        section={ledgerTab}
        onSelect={selectSection}
      />
    </PageShell>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: 16,
    paddingBottom: 40,
  },
  sectionContainer: {
    gap: 16,
  },
  subTabsRow: {
    flexDirection: "row",
    gap: 8,
  },
  auditViewRow: {
    flexDirection: "row",
    gap: 6,
  },
  itemList: {
    gap: 8,
  },
  searchAndMonthRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  notice: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    gap: 4,
  },
  noticeTitle: {
    fontSize: 13,
    fontWeight: "700",
  },
  noticeBody: {
    fontSize: 12,
    lineHeight: 17,
  },
  monthStatus: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 4,
  },
  monthPickerChip: {
    alignSelf: "flex-start",
    minHeight: 44,
  },
  itemCard: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    padding: 14,
    borderRadius: 16,
    borderWidth: 1,
  },
  itemLeft: {
    flex: 1,
    marginRight: 12,
    gap: 2,
  },
  categoryBadge: {
    alignSelf: "flex-start",
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 8,
    marginBottom: 4,
  },
  categoryBadgeText: {
    fontSize: 11,
    fontWeight: "700",
  },
  itemTitle: {
    fontSize: 14,
    fontWeight: "600",
  },
  itemSubtitle: {
    fontSize: 11,
  },
});
