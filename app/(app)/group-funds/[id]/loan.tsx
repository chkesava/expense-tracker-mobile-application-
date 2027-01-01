import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Landmark } from "lucide-react-native";

import { EmptyState } from "@/components/common/EmptyState";
import { ErrorState } from "@/components/common/ErrorState";
import { LoadingState } from "@/components/common/LoadingState";
import { FinancialAmount } from "@/components/dashboard/FinancialAmount";
import { MetaLabel, Section } from "@/components/dashboard/primitives";
import { GroupFundEventSheet, type GroupFundEventValues } from "@/components/groupFunds/GroupFundEventSheet";
import { GroupFundLoanDuesSection } from "@/components/groupFunds/GroupFundLoanDuesSection";
import { GroupLoanAllocationChangeSheet } from "@/components/groupFunds/GroupLoanAllocationChangeSheet";
import { GroupLoanAllocationSection } from "@/components/groupFunds/GroupLoanAllocationSection";
import { GroupLoanDisbursementSheet } from "@/components/groupFunds/GroupLoanDisbursementSheet";
import { GroupLoanRepaymentSheet } from "@/components/groupFunds/GroupLoanRepaymentSheet";
import { GroupLoanReopenSheet } from "@/components/groupFunds/GroupLoanReopenSheet";
import { PageHeader } from "@/components/layout/PageHeader";
import { PageShell } from "@/components/layout/PageShell";
import { Button } from "@/components/ui/Button";
import { useAccountTypes } from "@/hooks/useAccountTypes";
import { useAccounts } from "@/hooks/useAccounts";
import { useDisplayCurrency } from "@/hooks/useDisplayCurrency";
import { useGhostMoney } from "@/hooks/useGhostMoney";
import { useGroupFundActions } from "@/hooks/useGroupFundActions";
import { useGroupFundHistory } from "@/hooks/useGroupFundHistory";
import { useGroupFundLoan } from "@/hooks/useGroupFundLoan";
import { useGroupFunds } from "@/hooks/useGroupFunds";
import { useGroupLoanAdvanceActions } from "@/hooks/useGroupLoanAdvanceActions";
import { appDialog } from "@/lib/appDialog";
import { logError } from "@/lib/errors";
import { useAuth } from "@/providers/AuthProvider";
import { useSettings } from "@/providers/SettingsProvider";
import { loadGroupFund } from "@/services/groupFunds/groupFundStore";
import type { GroupFund, GroupFundEvent } from "@/shared/types/groupFund";
import { formatDisplayDate, formatMonthLabel } from "@/shared/utils/dateDisplay";
import { todayDateKey } from "@/shared/utils/dates";
import { groupFundAccountOptions } from "@/shared/utils/groupFundDocs";
import { reversedGroupFundEventIds } from "@/shared/utils/groupFundMath";
import { canReverseGroupFundEvent, describeGroupFundEvent } from "@/shared/utils/groupFundMessages";
import { useTheme } from "@/theme/ThemeProvider";

/**
 * Group Loan Phase 4E/4F/4G: one loan's overview, its complete frozen
 * schedule, who it's allocated to, member-wise dues collected toward it, and
 * the actual bank repayments recorded against it. Every figure is read
 * straight off the loan document or composed from existing pure utilities;
 * nothing here recomputes a schedule or re-derives `totals.outstanding`.
 *
 * Three write paths, each used for exactly what it's for (never mixed):
 *   - `GroupFundEventSheet`'s "contribution" mode (member dues — ordinary
 *     outbox, locked to the loan's own purpose, Phase 4F);
 *   - `GroupLoanRepaymentSheet` → `recordLoanRepayment` (a plain bank
 *     repayment, ordinary outbox — the only path, since Phase 6A retired the
 *     organiser-advance mechanic: docs/GROUP_LOAN_PHASE_6A.md, following
 *     Phase 5F's audit);
 *   - the trusted backend's `correctRepayment` for correcting a repayment —
 *     a plain repayment's reversal goes through the ordinary, unmodified
 *     `actions.reverse`, exactly as the main fund screen already does for
 *     every other event. `advanceActions.reverseAdvanceRepayment` is kept
 *     only to correctly undo a historical advance-carrying repayment, if one
 *     already exists from before Phase 6A (believed none do — the mechanic
 *     was never enabled in production — but historical data is never
 *     deleted or left unhandled).
 * None of these ever writes to `groupFundLoans/{loanId}` directly from the
 * client, and no disbursement form exists here (still out of scope).
 */
export default function GroupFundLoanScreen() {
  // `loan` names a specific loan (a closed one, from the fund screen's past
  // loans); without it the fund's active loan is shown.
  const { id, loan: loanParam } = useLocalSearchParams<{ id: string; loan?: string }>();
  const router = useRouter();
  const { theme } = useTheme();
  const { settings } = useSettings();
  const currency = useDisplayCurrency();
  const money = useGhostMoney(currency);
  const { accounts } = useAccounts();
  const { accountTypes } = useAccountTypes();
  const actions = useGroupFundActions();
  const advanceActions = useGroupLoanAdvanceActions();
  const [collecting, setCollecting] = useState<{ memberId: string; period: string; amount: number } | null>(null);
  const [repaymentSheet, setRepaymentSheet] = useState<{ mode: "record" | "correct"; target?: GroupFundEvent } | null>(null);
  const [disbursing, setDisbursing] = useState(false);
  const [allocating, setAllocating] = useState(false);
  const [reopening, setReopening] = useState(false);
  const { funds, loading: fundsLoading } = useGroupFunds();
  const listed = funds.find((f) => f.id === id) ?? null;
  const { user } = useAuth();
  const [direct, setDirect] = useState<{ id: string; fund: GroupFund | null } | null>(null);
  useEffect(() => {
    if (listed || fundsLoading || !user?.uid || !id || direct?.id === id) return;
    let live = true;
    void loadGroupFund(user.uid, id)
      .then((found) => live && setDirect({ id, fund: found }))
      .catch((failure) => {
        logError("groupFundLoan.screen.loadFund", failure);
        if (live) setDirect({ id, fund: null });
      });
    return () => {
      live = false;
    };
  }, [listed, fundsLoading, user?.uid, id, direct?.id]);
  const fund = listed ?? (direct?.id === id ? direct.fund : null);
  const resolvingFund = !listed && !fundsLoading && direct?.id !== id;

  // Closing a loan clears `fund.activeLoanId`; the screen keeps showing the
  // loan it was opened on (to reopen it, correct a repayment, read its
  // history) instead of flipping to "No active loan" (E2E B5).
  const shownLoanIdRef = useRef<string | undefined>(undefined);
  const loanId = (typeof loanParam === "string" && loanParam) || fund?.activeLoanId || shownLoanIdRef.current || undefined;
  if (loanId) shownLoanIdRef.current = loanId;
  const { loan, loading: loanLoading, error: loanError, retry } = useGroupFundLoan(loanId);

  const typeNames = useMemo(() => new Map(accountTypes.map((t) => [t.id, t.name])), [accountTypes]);
  const accountOptions = useMemo(() => groupFundAccountOptions(accounts, typeNames), [accounts, typeNames]);
  const accountName = useMemo(() => {
    const names = new Map(accounts.map((a) => [a.id, a.name]));
    return (accountId: string) => names.get(accountId) ?? "Deleted account";
  }, [accounts]);

  // Group Loan Phase 4G: the loan's own bank repayments and their reversals —
  // a filtered slice of the fund's full history (the same bounded,
  // already-paginated read the main fund screen already uses), never a
  // separate query. `loan_disbursement`/`advance_repayment`/`contribution`
  // kinds are excluded: those are different concerns (member dues are
  // `GroupFundLoanDuesSection`'s own job, Phase 4F).
  const history = useGroupFundHistory(fund?.id);
  const repaymentEvents = useMemo(
    () => history.events.filter((e) => e.loanId === loanId && (e.kind === "payout" || (e.kind === "reversal" && e.reversedKind === "payout"))),
    [history.events, loanId]
  );
  const reversedIds = useMemo(() => reversedGroupFundEventIds(history.events), [history.events]);
  // The caption counts repayments; a correction row is not a second repayment (E2E B8).
  const repaymentCount = useMemo(() => repaymentEvents.filter((e) => e.kind === "payout").length, [repaymentEvents]);

  const back = () => (router.canGoBack() ? router.back() : router.replace(`/group-funds/${id}`));
  const header = (title: string) => <PageHeader title={title} icon={<Landmark size={20} color={theme.colors.primary} />} onBack={back} />;

  if (fundsLoading || resolvingFund) {
    return (
      <PageShell scrollable={false}>
        {header("Loan")}
        <LoadingState variant="spinner" />
      </PageShell>
    );
  }
  if (!fund) {
    return (
      <PageShell scrollable={false}>
        {header("Loan")}
        <EmptyState title="This fund isn't here" description="It may have been deleted, or the link is out of date." />
      </PageShell>
    );
  }
  if (!loanId) {
    return (
      <PageShell scrollable={false}>
        {header(fund.name)}
        <EmptyState title="No active loan" description="This fund doesn't have a loan set up right now." />
      </PageShell>
    );
  }
  if (loanError) {
    return (
      <PageShell scrollable={false}>
        {header(fund.name)}
        <ErrorState title="Couldn't load this loan" description={loanError.message} onRetry={loanError.retryable ? retry : undefined} />
      </PageShell>
    );
  }
  if (loanLoading || !loan) {
    return (
      <PageShell scrollable={false}>
        {header(fund.name)}
        <LoadingState variant="spinner" />
      </PageShell>
    );
  }
  if (loan.fundId !== fund.id) {
    return (
      <PageShell scrollable={false}>
        {header(fund.name)}
        <EmptyState title="This loan isn't part of this fund" description="The link may be out of date." />
      </PageShell>
    );
  }

  // Authoritative, stored figures only. `totals.outstanding` is maintained by
  // the write builders from actual repayment events — never re-derived here
  // from the projected schedule's `closing` column.
  const disbursed = loan.totals.disbursedPrincipal ?? 0;
  const remainingDisbursement = Math.max(0, loan.sanctionedPrincipal - disbursed);
  const muted = { color: theme.colors.mutedForeground };

  // Presentation-only totals of the frozen schedule's own already-computed
  // rows (not a recalculation of the schedule itself, and not `totals.*`):
  // every row's `interest`/`payment` was fixed at loan creation.
  const projectedTotalInterest = loan.schedule.reduce((sum, row) => sum + row.interest, 0);
  const projectedTotalPayment = loan.schedule.reduce((sum, row) => sum + row.payment, 0);

  /**
   * Reverse: a plain repayment goes through the same `actions.reverse` the
   * main fund screen already uses for every other event (unmodified).
   * An advance-carrying one must go through the trusted backend — the
   * builder itself refuses the reverse otherwise (`not_an_advance_repayment`
   * if this ever got the routing backwards), so this is a UX convenience,
   * not the authoritative gate.
   */
  const onRepaymentPress = (event: GroupFundEvent) => {
    if (fund.status === "archived" || !canReverseGroupFundEvent(event, reversedIds)) return;
    // Phase 5B requirement 3: both reversal paths (`repaymentUndo`, shared by
    // the ordinary and the trusted-backend route — confirmed in
    // docs/GROUP_LOAN_PHASE_5A_AUDIT.md) already refuse `loan_closed`
    // authoritatively; this only avoids the avoidable failed round trip by
    // not offering "Undo" at all once the loan is closed. "Correct details"
    // stays available either way (`buildLoanRepaymentCorrection` works on a
    // closed loan by design).
    const canUndo = loan.status === "active";
    // The same confirmation the fund screen's history gives every undo (E2E
    // B7): money moves back and the account is credited, so never on one tap.
    const confirmUndo = () =>
      appDialog.show({
        title: "Undo this payout?",
        message: `A correction is added to the history${
          event.accountEntryIds?.length ? " and the account balance is put back" : ""
        }. The loan's repaid principal and interest move back too. The original entry is kept.`,
        buttons: [
          { text: "Keep it", style: "cancel" },
          {
            text: "Undo",
            style: "destructive",
            onPress: () =>
              void (event.advanceAmount && event.advanceAmount > 0
                ? advanceActions.reverseAdvanceRepayment(fund.id, loan.id, event.id, todayDateKey(), undefined, loan.version)
                : actions.reverse(fund.id, event, todayDateKey())),
          },
        ],
      });
    appDialog.actionMenu("This repayment", [
      ...(canUndo ? [{ text: "Undo", style: "destructive" as const, onPress: confirmUndo }] : []),
      { text: "Correct details", onPress: () => setRepaymentSheet({ mode: "correct", target: event }) },
    ]);
  };

  const onCloseLoan = () => {
    appDialog.show({
      title: "Close this loan?",
      message: "Marks it fully repaid and archives its purposes. You can reopen it later if a correction needs to change its principal.",
      buttons: [
        { text: "Not yet", style: "cancel" },
        { text: "Close loan", style: "destructive", onPress: () => void actions.closeLoan(fund.id, loan.id, actions.newEventId()) },
      ],
    });
  };

  const owedToOrganiser = Math.max(0, (loan.totals.advanced ?? 0) - (loan.totals.advanceRepaid ?? 0));

  return (
    <PageShell>
      {header(loan.name)}
      <View style={{ gap: theme.space.md, paddingBottom: theme.space.xl }}>
        <Section title="Loan overview" subtitle={loan.status === "closed" ? "Closed" : "Active"}>
          <View style={{ gap: theme.space.sm }}>
            <View style={styles.stats}>
              <View style={styles.stat}>
                <MetaLabel>Sanctioned principal</MetaLabel>
                <FinancialAmount value={loan.sanctionedPrincipal} currency={currency} size="md" weight="bold" />
              </View>
              <View style={styles.stat}>
                <MetaLabel>Interest-bearing principal</MetaLabel>
                <FinancialAmount value={loan.interestBearingPrincipal} currency={currency} size="md" weight="semibold" />
              </View>
              <View style={styles.stat}>
                <MetaLabel>Disbursed so far</MetaLabel>
                <FinancialAmount value={disbursed} currency={currency} size="md" weight="semibold" />
                {disbursed === 0 ? <Text style={muted}>Not yet disbursed</Text> : null}
              </View>
              <View style={styles.stat}>
                <MetaLabel>Remaining to disburse</MetaLabel>
                <FinancialAmount value={remainingDisbursement} currency={currency} size="md" weight="semibold" />
              </View>
              <View style={styles.stat}>
                <MetaLabel>Annual rate</MetaLabel>
                <Text style={[styles.value, { color: theme.colors.foreground }]}>{loan.annualRatePct}%</Text>
              </View>
              <View style={styles.stat}>
                <MetaLabel>Tenure</MetaLabel>
                <Text style={[styles.value, { color: theme.colors.foreground }]}>{loan.tenureMonths} months</Text>
              </View>
              <View style={styles.stat}>
                <MetaLabel>Monthly installment</MetaLabel>
                <FinancialAmount value={loan.installment} currency={currency} size="md" weight="semibold" />
              </View>
              <View style={styles.stat}>
                <MetaLabel>Outstanding (actual)</MetaLabel>
                <FinancialAmount value={loan.totals.outstanding} currency={currency} size="md" weight="bold" />
              </View>
            </View>
            {loan.reopenedAtMs ? <Text style={muted}>Reopened {formatDisplayDate(new Date(loan.reopenedAtMs), settings.dateFormat)}</Text> : null}
            {loan.status === "active" && disbursed === 0 ? (
              <Button variant="secondary" onPress={() => setDisbursing(true)}>
                Record bank disbursement
              </Button>
            ) : null}
            {loan.status === "active" && Math.abs(loan.totals.outstanding) <= 0.005 ? (
              <Button variant="secondary" onPress={onCloseLoan}>
                Close this loan
              </Button>
            ) : null}
            {loan.status === "closed" ? (
              <Button variant="secondary" onPress={() => setReopening(true)}>
                Reopen this loan
              </Button>
            ) : null}
          </View>
        </Section>

        <GroupFundLoanDuesSection
          fund={fund}
          loan={loan}
          currency={currency}
          onCollect={(memberId, period, amount) => setCollecting({ memberId, period, amount })}
        />

        <Section title="Repayment progress (actual)" subtitle="From real bank repayments, not the projection below">
          <View style={styles.stats}>
            <View style={styles.stat}>
              <MetaLabel>Principal repaid</MetaLabel>
              <FinancialAmount value={loan.totals.principalRepaid} currency={currency} size="sm" weight="semibold" />
            </View>
            <View style={styles.stat}>
              <MetaLabel>Interest paid</MetaLabel>
              <FinancialAmount value={loan.totals.interestPaid} currency={currency} size="sm" weight="semibold" />
            </View>
            {loan.totals.advanced ? (
              <View style={styles.stat}>
                <MetaLabel>Organiser advance owed (historical)</MetaLabel>
                <FinancialAmount value={owedToOrganiser} currency={currency} size="sm" weight="semibold" />
              </View>
            ) : null}
          </View>
          {/*
           * Phase 6A (docs/GROUP_LOAN_PHASE_6A.md): the organiser-advance
           * mechanic was retired — Phase 5F found it created a personal
           * lending relationship the organiser should never have to carry.
           * The figure above is read-only, kept only for any pre-existing
           * historical loan that already carries one (believed none do; the
           * mechanic was never enabled in production). There is deliberately
           * no "pay back the organiser" action anymore — new repayments can
           * never exceed what the group has actually collected.
           */}
        </Section>

        <Section title="Bank repayments (actual)" subtitle={loan.status === "closed" ? "Closed — no further repayments can be recorded" : "Tap an entry to undo or correct it"}>
          <View style={{ gap: theme.space.sm }}>
            {loan.status !== "closed" ? (
              <Button variant="primary" onPress={() => setRepaymentSheet({ mode: "record" })}>
                Record a bank repayment
              </Button>
            ) : null}
            {history.error ? (
              <ErrorState title="Couldn't load repayments" description={history.error.message} onRetry={history.error.retryable ? history.retry : undefined} />
            ) : history.loading ? (
              <LoadingState variant="spinner" />
            ) : repaymentEvents.length === 0 && !history.hasMore ? (
              <Text style={muted}>No bank repayments recorded yet.</Text>
            ) : repaymentEvents.length === 0 ? (
              <View style={{ gap: theme.space.sm }}>
                <Text style={muted}>
                  None in the {history.events.length} history entries checked so far — an earlier repayment may not be loaded yet.
                </Text>
                <Button variant="ghost" onPress={() => void history.loadMore()} disabled={history.loadingMore}>
                  {history.loadingMore ? "Checking…" : "Check for older entries"}
                </Button>
              </View>
            ) : (
              <View>
                {/*
                 * Phase 4G correction: this list is a client-side filter of
                 * the fund's own bounded, already-paginated history (SPENDLY-687's
                 * convention) — not a dedicated loan query (none was added;
                 * none was genuinely needed). Because other events (member
                 * dues, transfers, …) share the same page, `history.hasMore`
                 * says whether MORE HISTORY remains, not whether more
                 * REPAYMENTS remain — the caption below makes that
                 * distinction explicit instead of implying this list is
                 * complete whenever a page boundary is reached.
                 */}
                <Text style={[muted, styles.scheduleNote]}>
                  {history.hasMore
                    ? `${repaymentCount} repayment${repaymentCount === 1 ? "" : "s"} found in the ${history.events.length} history entries loaded so far — older entries exist and may include more.`
                    : `${repaymentCount} repayment${repaymentCount === 1 ? "" : "s"} — this fund's full history has been checked, nothing older remains.`}
                </Text>
                {repaymentEvents.map((event, i) => {
                  const row = describeGroupFundEvent(event, fund, accountName);
                  const undone = reversedIds.has(event.id);
                  return (
                    <Pressable
                      key={event.id}
                      onPress={() => onRepaymentPress(event)}
                      disabled={fund.status === "archived" || !canReverseGroupFundEvent(event, reversedIds)}
                      accessibilityRole="button"
                      accessibilityLabel={`${row.title}, ${row.detail}, ${formatDisplayDate(event.date, settings.dateFormat)}`}
                      style={[styles.line, i < repaymentEvents.length - 1 && { borderBottomWidth: StyleSheet.hairlineWidth, borderColor: theme.colors.border }]}
                    >
                      <View style={styles.flex}>
                        <Text style={[styles.lineTitle, { color: theme.colors.foreground }, undone && styles.struck]}>{row.title}</Text>
                        <Text style={[styles.lineDetail, muted]}>
                          {[formatDisplayDate(event.date, settings.dateFormat), row.detail, undone ? "Undone" : null, event.advanceAmount ? `${money(event.advanceAmount)} advance` : null]
                            .filter(Boolean)
                            .join(" · ")}
                        </Text>
                      </View>
                      <FinancialAmount value={row.heldDelta === 0 ? event.amount : row.heldDelta} currency={currency} size="sm" weight="semibold" sign={row.heldDelta === 0 ? "none" : "auto"} />
                    </Pressable>
                  );
                })}
                {history.hasMore ? (
                  <Button variant="ghost" onPress={() => void history.loadMore()} disabled={history.loadingMore}>
                    {history.loadingMore ? "Checking…" : "Check for older entries"}
                  </Button>
                ) : null}
              </View>
            )}
          </View>
        </Section>

        <Section title="Projected amortization schedule" subtitle={`Frozen at setup · total projected interest ${money(projectedTotalInterest)} · total payment ${money(projectedTotalPayment)}`}>
          <Text style={[muted, styles.scheduleNote]}>Never evidence of an actual payment — compare against "Repayment progress" above for what's actually happened.</Text>
          <View>
            {loan.schedule.map((row, i) => (
              <View
                key={row.installment}
                style={[styles.scheduleRow, i < loan.schedule.length - 1 && { borderBottomWidth: StyleSheet.hairlineWidth, borderColor: theme.colors.border }]}
              >
                <View style={styles.flex}>
                  <Text style={[styles.lineTitle, { color: theme.colors.foreground }]}>
                    #{row.installment} · {formatMonthLabel(row.period, settings.dateFormat, { long: true })}
                  </Text>
                  <Text style={[styles.lineDetail, muted]}>
                    {money(row.principal)} principal · {money(row.interest)} interest · projected closing {money(row.closing)}
                  </Text>
                </View>
                <FinancialAmount value={row.payment} currency={currency} size="sm" weight="semibold" />
              </View>
            ))}
          </View>
        </Section>

        <GroupLoanAllocationSection fund={fund} loan={loan} onPropose={() => setAllocating(true)} />
      </View>

      {collecting ? (
        <GroupFundEventSheet
          visible
          mode="contribution"
          fund={fund}
          accounts={accountOptions}
          newEventId={actions.newEventId}
          checkMemberMonth={(memberId, purposeId, forPeriod) => actions.checkMemberMonth(fund, memberId, purposeId, forPeriod)}
          initial={{ memberId: collecting.memberId, purposeId: loan.purposeId, period: collecting.period, amount: collecting.amount }}
          lockPurposeId={loan.purposeId}
          onClose={() => setCollecting(null)}
          onSubmit={(eventId: string, v: GroupFundEventValues) =>
            // Loan dues, not a plain contribution: the builder needs the loan
            // (E2E B3 — `addContribution` was refused with `loan_required`).
            actions.recordLoanDues(fund.id, loan.id, eventId, {
              purposeId: v.purposeId,
              memberId: v.memberId,
              amount: v.amount,
              date: v.date,
              period: v.period,
              accountId: v.accountId,
              note: v.note || undefined,
            })
          }
        />
      ) : null}

      {repaymentSheet ? (
        <GroupLoanRepaymentSheet
          visible
          mode={repaymentSheet.mode}
          fund={fund}
          loan={loan}
          accounts={accountOptions}
          target={repaymentSheet.target}
          newEventId={actions.newEventId}
          recordLoanRepayment={actions.recordLoanRepayment}
          correctRepayment={advanceActions.correctRepayment}
          onClose={() => setRepaymentSheet(null)}
        />
      ) : null}

      {disbursing ? (
        <GroupLoanDisbursementSheet
          visible
          loan={loan}
          newEventId={actions.newEventId}
          onClose={() => setDisbursing(false)}
          onSubmit={(eventId, input) => actions.disburseLoan(fund.id, loan.id, eventId, input)}
        />
      ) : null}

      {allocating ? (
        <GroupLoanAllocationChangeSheet
          visible
          fund={fund}
          loan={loan}
          newEventId={actions.newEventId}
          onClose={() => setAllocating(false)}
          onSubmit={(eventId, input) => actions.changeLoanAllocation(fund.id, loan.id, eventId, input)}
        />
      ) : null}

      {reopening ? (
        <GroupLoanReopenSheet
          visible
          newEventId={actions.newEventId}
          onClose={() => setReopening(false)}
          onSubmit={(eventId, input) => actions.reopenLoan(fund.id, loan.id, eventId, input)}
        />
      ) : null}
    </PageShell>
  );
}

const styles = StyleSheet.create({
  stats: { flexDirection: "row", flexWrap: "wrap", gap: 16 },
  stat: { gap: 2, minWidth: 130 },
  value: { fontSize: 15, fontWeight: "700" },
  flex: { flex: 1 },
  scheduleRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 10 },
  scheduleNote: { marginBottom: 8, fontSize: 11 },
  lineTitle: { fontSize: 14, fontWeight: "600" },
  lineDetail: { fontSize: 12, marginTop: 2 },
  line: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 10 },
  struck: { textDecorationLine: "line-through" },
});
