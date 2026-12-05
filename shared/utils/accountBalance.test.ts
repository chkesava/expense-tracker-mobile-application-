import { describe, expect, it, vi } from "vitest";
import type {
  Account,
  AccountPayment,
  AccountTransfer,
  Expense,
  Income,
} from "../types/expense";
import type { Borrowing, BorrowingRepayment } from "../types/borrowing";
import type {
  Receivable,
  ReceivableRepayment,
} from "../types/receivable";
import {
  buildAccountActivities,
  partialLedgerBoundary,
  computeBankBalance,
  computeOutstandingCredit,
  getCreditBillHistory,
  previewBalanceAfterBillPayment,
  previewBalanceAfterTransaction,
} from "./accountBalance";
import type { OpenCreditBillSlice } from "./accountBalance";

describe("account activity ledger", () => {
  it("shows the final running balance on the first row when same-day activity exists", () => {
    const account: Account = {
      id: "bank-1",
      name: "Bank",
      typeId: "bank-type",
      openingBalance: 1000,
      balanceInitialized: true,
      balanceAsOfDate: "2026-06-01",
    };
    const payments: AccountPayment[] = [
      {
        id: "payment-1",
        fromAccountId: "bank-1",
        toAccountId: "card-1",
        amount: 200,
        date: "2026-06-01",
        sourceType: "account",
      },
    ];
    const entries = [
      {
        id: "entry-1",
        accountId: "bank-1",
        amount: 100,
        direction: "debit" as const,
        date: "2026-06-01",
      },
    ];

    const currentBalance = computeBankBalance(account, [], [], payments, entries);
    const activities = buildAccountActivities(
      account,
      "Bank",
      [],
      [],
      payments,
      entries
    );

    expect(currentBalance).toBe(700);
    expect(activities[0]?.runningBalance).toBe(currentBalance);
    expect(activities.map((activity) => activity.id)).toEqual([
      "payment-1",
      "entry-entry-1",
    ]);
  });

  it("moves money between accounts without treating it as income or an expense", () => {
    const cash: Account = {
      id: "cash-1",
      name: "Hand cash",
      typeId: "cash-type",
      openingBalance: 1000,
      balanceInitialized: true,
      balanceAsOfDate: "2026-06-01",
    };
    const bank: Account = {
      id: "bank-1",
      name: "Bank",
      typeId: "bank-type",
      openingBalance: 200,
      balanceInitialized: true,
      balanceAsOfDate: "2026-06-01",
    };
    const transfers: AccountTransfer[] = [{
      id: "transfer-1",
      fromAccountId: "cash-1",
      toAccountId: "bank-1",
      amount: 300,
      date: "2026-06-10",
    }];

    expect(computeBankBalance(cash, [], [], [], [], transfers)).toBe(700);
    expect(computeBankBalance(bank, [], [], [], [], transfers)).toBe(500);

    const cashActivity = buildAccountActivities(
      cash,
      "Cash",
      [],
      [],
      [],
      [],
      transfers,
      { "bank-1": "Bank" }
    )[0];
    const bankActivity = buildAccountActivities(
      bank,
      "Bank",
      [],
      [],
      [],
      [],
      transfers,
      { "cash-1": "Hand cash" }
    )[0];

    expect(cashActivity).toMatchObject({ type: "debit", isTransfer: true, counterpartyName: "Bank" });
    expect(bankActivity).toMatchObject({ type: "credit", isTransfer: true, counterpartyName: "Hand cash" });
  });

  it("keeps every live bank flow aligned with the final running balance", () => {
    const account: Account = {
      id: "bank-1",
      name: "Bank",
      typeId: "bank-type",
      openingBalance: 1000,
      balanceInitialized: true,
      balanceAsOfDate: "2026-01-01",
    };
    const expenses: Expense[] = [
      {
        id: "expense-live",
        amount: 100,
        date: "2026-02-02",
        month: "2026-02",
        category: "Food",
        accountId: account.id,
        note: "Lunch",
        createdAt: "2026-02-02T00:00:00.000Z",
      },
      {
        id: "expense-deleted",
        amount: 400,
        date: "2026-02-03",
        month: "2026-02",
        category: "Food",
        accountId: account.id,
        note: "Deleted",
        createdAt: "2026-02-03T00:00:00.000Z",
        deletedAt: "2026-02-04T00:00:00.000Z",
      },
    ];
    const incomes: Income[] = [{
      id: "income",
      amount: 500,
      date: "2026-02-01",
      month: "2026-02",
      source: "Salary",
      accountId: account.id,
      note: "Salary",
      createdAt: "2026-02-01T00:00:00.000Z",
    }];
    const payments: AccountPayment[] = [
      {
        id: "payment-live",
        fromAccountId: account.id,
        toAccountId: "card-1",
        amount: 150,
        date: "2026-02-05",
      },
      {
        id: "payment-voided",
        fromAccountId: account.id,
        toAccountId: "card-1",
        amount: 600,
        date: "2026-02-06",
        voidedAt: "2026-02-06T00:00:00.000Z",
      },
    ];
    const entries = [{
      id: "entry",
      accountId: account.id,
      amount: 50,
      direction: "credit" as const,
      date: "2026-02-04",
    }];
    const transfers: AccountTransfer[] = [{
      id: "transfer",
      fromAccountId: account.id,
      toAccountId: "savings-1",
      amount: 200,
      date: "2026-02-06",
    }];
    const borrowings: Borrowing[] = [{
      id: "borrowing",
      userId: "user-1",
      lenderType: "BANK",
      lenderName: "Lender",
      principalAmount: 300,
      interestRate: 0,
      interestType: "NONE",
      interestFrequency: "NONE",
      interestBasis: "OUTSTANDING_PRINCIPAL",
      borrowedDate: "2026-02-07",
      creditedAccountId: account.id,
      status: "ACTIVE",
    }];
    const repayments: BorrowingRepayment[] = [{
      id: "repayment",
      borrowingId: "borrowing",
      amount: 50,
      paymentAccountId: account.id,
      date: "2026-02-08",
    }];
    const receivables: Receivable[] = [{
      id: "receivable",
      userId: "user-1",
      personType: "FRIEND",
      personName: "Friend",
      originalAmount: 75,
      lentDate: "2026-02-09",
      sourceAccountId: account.id,
      status: "ACTIVE",
    }];
    const collections: ReceivableRepayment[] = [{
      id: "collection",
      receivableId: "receivable",
      amount: 25,
      receivedAccountId: account.id,
      date: "2026-02-10",
    }];

    const activities = buildAccountActivities(
      account,
      "Bank",
      expenses,
      incomes,
      payments,
      entries,
      transfers,
      undefined,
      { borrowings, borrowingRepayments: repayments },
      { receivables, receivableRepayments: collections }
    );
    const balance = computeBankBalance(
      account,
      expenses,
      incomes,
      payments,
      entries,
      transfers,
      borrowings,
      repayments,
      receivables,
      collections
    );

    expect(activities.map((activity) => activity.id)).not.toContain("expense-deleted");
    expect(activities.map((activity) => activity.id)).not.toContain("payment-voided");
    expect(activities[0]).toMatchObject({
      id: "receivable-repay-in-collection",
      runningBalance: 1300,
    });
    expect(activities[0]?.runningBalance).toBe(balance);
  });
});

describe("savings-interest credit entries in the ledger (SPENDLY-801)", () => {
  it("sums an interest_credit entry into the balance exactly like any other credit, and flags it distinctly", () => {
    const account: Account = {
      id: "bank-1",
      name: "Bank",
      typeId: "bank-type",
      openingBalance: 1000,
      balanceInitialized: true,
      balanceAsOfDate: "2026-06-01",
    };
    const entries = [
      {
        id: "interest_bank-1_2026-06-02",
        accountId: "bank-1",
        amount: 12.5,
        direction: "credit" as const,
        date: "2026-06-02",
        source: "interest_credit" as const,
      },
    ];

    expect(computeBankBalance(account, [], [], [], entries)).toBe(1012.5);

    const activities = buildAccountActivities(account, "Bank", [], [], [], entries);
    const row = activities.find((a) => a.id === "entry-interest_bank-1_2026-06-02");
    expect(row?.isInterestCredit).toBe(true);
    expect(row?.isManualEntry).toBe(false);
    expect(row?.note).toBe("Interest credit");
  });
});

describe("editing a transaction from the details screen", () => {
  const bank: Account = {
    id: "bank-1",
    name: "Bank",
    typeId: "bank-type",
    openingBalance: 1000,
    balanceInitialized: true,
    balanceAsOfDate: "2026-06-01",
  };
  const wallet: Account = {
    id: "wallet-1",
    name: "Wallet",
    typeId: "cash-type",
    openingBalance: 500,
    balanceInitialized: true,
    balanceAsOfDate: "2026-06-01",
  };
  const groceries: Expense = {
    id: "exp-1",
    amount: 200,
    date: "2026-06-05",
    month: "2026-06",
    category: "Food",
    accountId: bank.id,
    note: "Groceries",
    createdAt: "2026-06-05T09:00:00.000Z",
  };
  const salary: Income = {
    id: "inc-1",
    amount: 300,
    date: "2026-06-03",
    month: "2026-06",
    source: "Salary",
    accountId: bank.id,
    note: "June salary",
    createdAt: "2026-06-03T09:00:00.000Z",
  };

  it("recomputes balance and running balance after an amount edit", () => {
    const before = buildAccountActivities(bank, "Bank", [groceries], [salary]);
    expect(before.map((row) => row.runningBalance)).toEqual([1100, 1300]);

    const edited = { ...groceries, amount: 450 };
    const after = buildAccountActivities(bank, "Bank", [edited], [salary]);
    expect(after.map((row) => row.runningBalance)).toEqual([850, 1300]);
    expect(computeBankBalance(bank, [edited], [salary])).toBe(850);
  });

  it("moves the effect to the new account when the account is changed", () => {
    const moved = { ...groceries, accountId: wallet.id };

    expect(computeBankBalance(bank, [moved], [salary])).toBe(1300);
    expect(computeBankBalance(wallet, [moved], [])).toBe(300);
    expect(
      buildAccountActivities(bank, "Bank", [moved], [salary]).map((row) => row.id)
    ).not.toContain(expect.stringContaining("exp-1"));
  });

  it("drops a soft-deleted row from balance and activity", () => {
    const deleted = { ...groceries, deletedAt: "2026-06-06T10:00:00.000Z" };

    expect(computeBankBalance(bank, [deleted], [salary])).toBe(1300);
    expect(buildAccountActivities(bank, "Bank", [deleted], [salary])).toHaveLength(1);
  });
});

describe("borrowing effect on account balances", () => {
  const bank: Account = {
    id: "acc-hdfc",
    name: "HDFC Bank",
    typeId: "bank-type",
    openingBalance: 5000,
    balanceInitialized: true,
    balanceAsOfDate: "2026-01-01",
  };

  const borrowing: Borrowing = {
    id: "b1",
    userId: "u1",
    lenderType: "FINANCE_INSTITUTION",
    lenderName: "Super Finance",
    principalAmount: 20000,
    interestRate: 12,
    interestType: "SIMPLE",
    interestFrequency: "ANNUAL",
    interestBasis: "OUTSTANDING_PRINCIPAL",
    borrowedDate: "2026-02-01",
    creditedAccountId: "acc-hdfc",
    status: "ACTIVE",
  };

  const repayment: BorrowingRepayment = {
    id: "r1",
    borrowingId: "b1",
    amount: 10000,
    principalComponent: 10000,
    interestComponent: 0,
    paymentAccountId: "acc-hdfc",
    date: "2026-03-01",
  };

  it("credits borrowed money into the account", () => {
    expect(computeBankBalance(bank, [], [], [], [], [], [borrowing])).toBe(25000);
  });

  it("debits repayments from the paying account", () => {
    expect(
      computeBankBalance(bank, [], [], [], [], [], [borrowing], [repayment])
    ).toBe(15000);
  });

  it("leaves the balance untouched when no borrowings are passed", () => {
    expect(computeBankBalance(bank, [], [])).toBe(5000);
  });

  it("ignores borrowings credited to a different account", () => {
    const elsewhere = { ...borrowing, creditedAccountId: "acc-other" };
    expect(computeBankBalance(bank, [], [], [], [], [], [elsewhere])).toBe(5000);
  });

  it("ignores a borrowing with no credited account", () => {
    const unlinked = { ...borrowing, creditedAccountId: null };
    expect(computeBankBalance(bank, [], [], [], [], [], [unlinked])).toBe(5000);
  });

  it("respects the balance-as-of baseline date", () => {
    const rebased = { ...bank, balanceAsOfDate: "2026-02-15" };
    // Borrowed 1 Feb is before the baseline, the 1 Mar repayment is after it.
    expect(
      computeBankBalance(rebased, [], [], [], [], [], [borrowing], [repayment])
    ).toBe(-5000);
  });

  it("adds a borrowing credit row to the activity feed", () => {
    const activities = buildAccountActivities(
      bank,
      "Bank",
      [],
      [],
      [],
      [],
      [],
      undefined,
      { borrowings: [borrowing], borrowingRepayments: [] }
    );

    expect(activities).toHaveLength(1);
    expect(activities[0]).toMatchObject({
      type: "credit",
      amount: 20000,
      isBorrowing: true,
      linkedBorrowingId: "b1",
      counterpartyName: "Super Finance",
    });
  });

  it("adds a repayment debit row flagged as a loan repayment", () => {
    const activities = buildAccountActivities(
      bank,
      "Bank",
      [],
      [],
      [],
      [],
      [],
      undefined,
      { borrowings: [borrowing], borrowingRepayments: [repayment] }
    );

    const repaymentRow = activities.find((a) => a.isLoanRepayment);
    expect(repaymentRow).toMatchObject({
      type: "debit",
      amount: 10000,
      linkedRepaymentId: "r1",
      linkedBorrowingId: "b1",
    });
    // A repayment is never an ordinary expense.
    expect(repaymentRow?.linkedExpenseId).toBeUndefined();
  });

  it("tracks the running balance through borrow then repay", () => {
    const activities = buildAccountActivities(
      bank,
      "Bank",
      [],
      [],
      [],
      [],
      [],
      undefined,
      { borrowings: [borrowing], borrowingRepayments: [repayment] }
    );

    // Newest first: repayment leaves 15000, borrowing left 25000.
    expect(activities[0]?.runningBalance).toBe(15000);
    expect(activities[1]?.runningBalance).toBe(25000);
  });

  it("keeps the activity feed empty when no liabilities are supplied", () => {
    expect(buildAccountActivities(bank, "Bank", [], [])).toHaveLength(0);
  });
});

describe("receivable effect on account balances", () => {
  const bank: Account = {
    id: "acc-hdfc",
    name: "HDFC",
    typeId: "bank",
    openingBalance: 50000,
    balanceAsOfDate: "2026-01-01",
  };

  const receivable: Receivable = {
    id: "rcv1",
    userId: "u1",
    personType: "FRIEND",
    personName: "Rahul",
    originalAmount: 20000,
    lentDate: "2026-02-01",
    sourceAccountId: "acc-hdfc",
    status: "ACTIVE",
  };

  const collection: ReceivableRepayment = {
    id: "rrp1",
    receivableId: "rcv1",
    amount: 8000,
    receivedAccountId: "acc-hdfc",
    date: "2026-03-01",
  };

  it("debits money lent from the source account", () => {
    expect(
      computeBankBalance(bank, [], [], [], [], [], [], [], [receivable])
    ).toBe(30000);
  });

  it("credits collections into the receiving account", () => {
    expect(
      computeBankBalance(
        bank,
        [],
        [],
        [],
        [],
        [],
        [],
        [],
        [receivable],
        [collection]
      )
    ).toBe(38000);
  });

  it("emits receivable debit and collection credit activity rows", () => {
    const activities = buildAccountActivities(
      bank,
      "Bank",
      [],
      [],
      [],
      [],
      [],
      undefined,
      undefined,
      { receivables: [receivable], receivableRepayments: [collection] }
    );

    expect(activities.find((a) => a.isReceivable)).toMatchObject({
      type: "debit",
      amount: 20000,
      linkedReceivableId: "rcv1",
    });
    expect(activities.find((a) => a.isReceivableRepayment)).toMatchObject({
      type: "credit",
      amount: 8000,
      linkedReceivableRepaymentId: "rrp1",
    });
  });
});

describe("floating-point safety in money math", () => {
  const bank: Account = {
    id: "acc-1",
    name: "Bank",
    typeId: "bank-type",
    openingBalance: 0,
    balanceInitialized: true,
  };

  function expenseOf(
    amount: number,
    date: string,
    accountId = "acc-1"
  ): Expense {
    return {
      amount,
      category: "Food",
      note: "",
      date,
      month: date.slice(0, 7),
      accountId,
      createdAt: null,
    };
  }

  it("sums decimal expenses without accumulating float residue", () => {
    // 0.1 + 0.2 !== 0.3 in raw JS float math; the balance must still land
    // on an exact 2-decimal value rather than 699.6999999999999-style noise.
    const expenses = [
      expenseOf(0.1, "2026-01-01"),
      expenseOf(0.2, "2026-01-02"),
    ];
    const withOpening: Account = { ...bank, openingBalance: 1 };
    const balance = computeBankBalance(withOpening, expenses, []);
    expect(balance).toBe(0.7);
    expect(Number.isInteger(balance * 100)).toBe(true);
  });

  it("handles a zero-amount expense without changing the balance", () => {
    const expenses = [expenseOf(0, "2026-01-01")];
    const withOpening: Account = { ...bank, openingBalance: 500 };
    expect(computeBankBalance(withOpening, expenses, [])).toBe(500);
  });

  it("handles very large amounts without precision loss at the cent level", () => {
    const withOpening: Account = { ...bank, openingBalance: 10_000_000.5 };
    const expenses = [expenseOf(1_234_567.25, "2026-01-01")];
    expect(computeBankBalance(withOpening, expenses, [])).toBe(8_765_433.25);
  });

  it("reflects an edited transaction amount via previewBalanceAfterTransaction", () => {
    // Simulates editing a 10.10 expense up to 15.75: preview excludes the
    // original row and re-applies the new amount, same pattern the edit
    // modal uses to show "what will my balance be after I save this".
    const withOpening: Account = { ...bank, openingBalance: 100 };
    const original = { ...expenseOf(10.1, "2026-01-05"), id: "exp-1" };
    const preview = previewBalanceAfterTransaction(
      withOpening,
      "Bank",
      [original],
      [],
      "expense",
      15.75,
      [],
      [],
      [],
      "exp-1"
    );
    expect(preview).toBe(84.25);
  });

  it("includes borrowings when previewing the balance after a new expense", () => {
    const withOpening: Account = { ...bank, openingBalance: 600 };
    const borrowing: Borrowing = {
      id: "b-cash",
      userId: "u1",
      lenderType: "FRIEND",
      lenderName: "Ravi",
      principalAmount: 10000,
      interestRate: 0,
      interestType: "SIMPLE",
      interestFrequency: "ONE_TIME",
      interestBasis: "OUTSTANDING_PRINCIPAL",
      borrowedDate: "2026-01-02",
      creditedAccountId: bank.id,
      status: "ACTIVE",
    };
    const preview = previewBalanceAfterTransaction(
      withOpening,
      "Cash",
      [],
      [],
      "expense",
      112,
      [],
      [],
      [],
      undefined,
      [borrowing]
    );
    expect(preview).toBe(10488);
  });

  it("previews remaining credit after an unpaid statement", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 7, 22));
    try {
      const preview = previewBalanceAfterTransaction(
        {
          id: "slice",
          name: "Slice",
          typeId: "credit-type",
          billGenerationDay: 21,
          creditLimit: 100000,
        },
        "Credit Card",
        [{ ...expenseOf(200, "2026-08-22"), accountId: "slice" }],
        [],
        "expense",
        100,
        [],
        [],
        [],
        undefined,
        [],
        [],
        [],
        [],
        [
          {
            id: "bill-aug",
            accountId: "slice",
            status: "UPCOMING",
            statementAmount: 17764,
            amountPaid: 0,
            statementDate: "2026-08-21",
            billingPeriodStart: "2026-07-22",
            billingPeriodEnd: "2026-08-21",
          },
        ]
      );
      expect(preview).toBe(99700);
    } finally {
      vi.useRealTimers();
    }
  });

  it("removes a deleted transaction's effect on the running balance", () => {
    const withOpening: Account = { ...bank, openingBalance: 100 };
    const kept = { ...expenseOf(20, "2026-01-01"), id: "exp-keep" };
    const deleted = { ...expenseOf(30, "2026-01-02"), id: "exp-delete" };
    // After deletion the app simply stops passing the deleted row in.
    const balanceAfterDelete = computeBankBalance(withOpening, [kept], []);
    expect(balanceAfterDelete).toBe(80);

    const stillPresent = computeBankBalance(withOpening, [
      kept,
      { ...deleted, deletedAt: "2026-09-17T00:00:00.000Z" },
    ], []);
    expect(stillPresent).toBe(80);
  });

  it("keeps a credit card cycle marked paid when float noise would otherwise leave a residue", () => {
    const card: Account = {
      id: "card-1",
      name: "Credit Card",
      typeId: "credit-type",
      billGenerationDay: 1,
      creditLimit: 50000,
    };
    // 0.1 + 0.2 is the textbook JS float case: it sums to
    // 0.30000000000000004, not exactly 0.3. Paid off with a single payment
    // for the exact nominal amount, this must still resolve to "paid".
    expect(0.1 + 0.2).not.toBe(0.3); // sanity check the repro is real
    const expenses: Expense[] = [
      expenseOf(0.1, "2026-01-05", "card-1"),
      expenseOf(0.2, "2026-01-06", "card-1"),
    ];
    const payments: AccountPayment[] = [
      {
        id: "pay-1",
        fromAccountId: "bank-1",
        toAccountId: "card-1",
        amount: 0.3,
        date: "2026-02-01",
        sourceType: "account",
      },
    ];

    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 2, 15)); // 15 Mar 2026 — a couple cycles after the payment
    try {
      const history = getCreditBillHistory(card, expenses, payments, 3);
      const paidCycle = history.find((c) => c.billedAmount > 0);
      expect(paidCycle?.status).toBe("paid");
      expect(paidCycle?.outstandingAmount).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("computes credit usage for decimal charges without a stray fractional cent", () => {
    const card: Account = {
      id: "card-1",
      name: "Credit Card",
      typeId: "credit-type",
      billGenerationDay: 1,
      creditLimit: 1000,
    };
    const expenses: Expense[] = [
      expenseOf(33.33, "2026-01-05", "card-1"),
      expenseOf(33.33, "2026-01-06", "card-1"),
      expenseOf(33.34, "2026-01-07", "card-1"),
    ];

    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 0, 20));
    try {
      const usage = computeOutstandingCredit(card, expenses, []);
      expect(usage.usedThisCycle).toBe(100);
      expect(usage.availableCredit).toBe(900);
    } finally {
      vi.useRealTimers();
    }
  });

  it("carries explicit expense clock time onto the activity without changing the ledger", () => {
    const account: Account = {
      id: "bank-1",
      name: "Bank",
      typeId: "bank-type",
      openingBalance: 16452,
      balanceInitialized: true,
      balanceAsOfDate: "2026-08-16",
    };
    const expenses: Expense[] = [
      {
        id: "exp-gym",
        amount: 1600,
        category: "Health",
        note: "[Subscription] GYM PERSONAL TRAINER",
        date: "2026-08-16",
        month: "2026-08",
        accountId: "bank-1",
        time: "20:12",
        createdAt: null,
      },
    ];
    const activities = buildAccountActivities(account, "Bank", expenses, []);
    expect(activities[0]?.time).toBe("08:12 PM");
    expect(activities[0]?.runningBalance).toBe(14852);
    expect(activities[0]?.category).toBe("Health");
  });

  it("sorts same-day rows by clock time, not credit-before-debit, and keeps running balances", () => {
    const account: Account = {
      id: "bank-1",
      name: "Bank",
      typeId: "bank-type",
      openingBalance: 1000,
      balanceInitialized: true,
      balanceAsOfDate: "2026-08-20",
    };
    const expenses: Expense[] = [
      {
        id: "exp-morning",
        amount: 200,
        category: "Food",
        note: "Breakfast",
        date: "2026-08-20",
        month: "2026-08",
        accountId: "bank-1",
        time: "08:00",
        createdAt: "2026-08-20T08:00:00",
      },
    ];
    const incomes: Income[] = [
      {
        id: "inc-evening",
        amount: 500,
        source: "UPI",
        note: "Mom gave money",
        date: "2026-08-20",
        month: "2026-08",
        accountId: "bank-1",
        time: "21:00",
        createdAt: "2026-08-20T21:00:00",
      },
    ];

    const activities = buildAccountActivities(account, "Bank", expenses, incomes);
    expect(activities.map((row) => row.note)).toEqual([
      "Mom gave money",
      "Breakfast",
    ]);
    // Newest first: evening income leaves 1300, morning expense left 800.
    expect(activities[0]?.runningBalance).toBe(1300);
    expect(activities[1]?.runningBalance).toBe(800);
  });
});

describe("buildAccountActivities running balance anchor (SPENDLY-487)", () => {
  const expense = (id: string, amount: number, date: string): Expense => ({
    id,
    amount,
    category: "Food",
    note: id,
    date,
    month: date.slice(0, 7),
    accountId: "bank-1",
    createdAt: null,
  });
  const salary: Income = {
    id: "salary",
    amount: 33000,
    source: "Salary",
    note: "Salary",
    date: "2026-05-01",
    month: "2026-05",
    accountId: "bank-1",
    createdAt: null,
  };
  // Full history: 33,000 in, then 10,000 + 500 + 52 out → 22,448.
  const all = [
    expense("old-rent", 10000, "2026-06-01"),
    expense("laddo", 500, "2026-10-08"),
    expense("curd", 52, "2026-10-10"),
  ];
  const stored: Account = {
    id: "bank-1",
    name: "Bank",
    typeId: "bank-type",
    openingBalance: 0,
    balanceInitialized: true,
    currentBalance: 22448,
  };

  it("matches the stored balance on the newest row when older pages are not loaded", () => {
    // Only the newest expense page is loaded: the June rent is missing, while
    // every income is loaded. The oldest loaded expense is 2026-10-08.
    const loadedFrom = partialLedgerBoundary([
      { dates: all.slice(1).map((e) => e.date), complete: false },
      { dates: [salary.date], complete: true },
    ]);
    expect(loadedFrom).toBe("2026-10-08");
    const recent = buildAccountActivities(
      stored,
      "Bank",
      all.slice(1),
      [salary],
      [],
      [],
      [],
      undefined,
      undefined,
      undefined,
      { ledgerComplete: false, loadedFrom }
    );
    expect(recent.map((row) => row.id)).toEqual(["curd", "laddo", "salary"]);
    expect(recent[0]?.runningBalance).toBe(22448);
    // At and below the boundary the rent gap would make any number a guess.
    expect(recent[1]?.runningBalance).toBeUndefined();
    expect(recent[2]?.runningBalance).toBeUndefined();
  });

  it("finds no boundary once every collection is complete", () => {
    expect(
      partialLedgerBoundary([
        { dates: ["2026-10-01"], complete: true },
        { dates: ["2026-05-01"], complete: true },
      ])
    ).toBeUndefined();
  });

  it("agrees with the forward replay when the full history is loaded", () => {
    const anchored = buildAccountActivities(stored, "Bank", all, [salary]);
    const replayed = buildAccountActivities(
      { ...stored, currentBalance: undefined },
      "Bank",
      all,
      [salary]
    );
    expect(anchored.map((row) => row.runningBalance)).toEqual(
      replayed.map((row) => row.runningBalance)
    );
    expect(anchored[0]?.runningBalance).toBe(22448);
    expect(anchored[anchored.length - 1]?.runningBalance).toBe(33000);
  });

  it("shows no running balance rather than a wrong one without a stored balance on a partial ledger", () => {
    const rows = buildAccountActivities(
      { ...stored, currentBalance: undefined },
      "Bank",
      all.slice(1),
      [salary],
      [],
      [],
      [],
      undefined,
      undefined,
      undefined,
      { ledgerComplete: false }
    );
    expect(rows.every((row) => row.runningBalance === undefined)).toBe(true);
  });

  it("does not trust a stored balance flagged for reconciliation", () => {
    const rows = buildAccountActivities(
      { ...stored, currentBalance: 999, balanceReconciliationStatus: "needs_reconciliation" },
      "Bank",
      all,
      [salary]
    );
    expect(rows[0]?.runningBalance).toBe(22448);
  });

  it("does not trust an unseeded stored balance", () => {
    const rows = buildAccountActivities(
      { ...stored, currentBalance: 999, balanceInitialized: false },
      "Bank",
      all,
      [salary]
    );
    expect(rows[0]?.runningBalance).toBe(22448);
  });
});

// SPENDLY-523: sanitized model of the HDFC report. Two bank → Demat top-ups
// were written as `accountEntries` debits without moving `currentBalance`, so
// the stored balance sat ₹24,500 above the ledger. The anchored "Balance
// after" walk (SPENDLY-487) then showed a chain that was consistent row to
// row but offset by the whole gap.
describe("stale stored balance after unapplied Demat top-ups (SPENDLY-523)", () => {
  const salary: Income = {
    id: "salary",
    amount: 60000,
    source: "Salary",
    note: "Salary",
    date: "2026-10-01",
    month: "2026-10",
    accountId: "hdfc",
    createdAt: null,
  };
  const gym: Expense = {
    id: "gym",
    amount: 1200,
    category: "Health",
    note: "[Subscription] GYM",
    date: "2026-10-15",
    month: "2026-10",
    accountId: "hdfc",
    createdAt: null,
    time: "09:35",
  };
  const topUps = [
    { id: "topup-1", accountId: "hdfc", amount: 4500, direction: "debit" as const, date: "2026-10-14", note: "Account fund transfer", time: "13:34" },
    { id: "topup-2", accountId: "hdfc", amount: 20000, direction: "debit" as const, date: "2026-10-15", note: "Account fund transfer", time: "09:36" },
  ];
  const ledgerBalance = 60000 - 1200 - 4500 - 20000; // 34,300
  const stale: Account = {
    id: "hdfc",
    name: "Hdfc bank",
    typeId: "bank-type",
    openingBalance: 0,
    balanceInitialized: true,
    balanceReconciliationStatus: "healthy",
    currentBalance: ledgerBalance + 24500,
  };

  it("reproduces the offset chain: every Balance after is high by the unapplied top-ups", () => {
    expect(computeBankBalance(stale, [gym], [salary], [], topUps)).toBe(ledgerBalance);
    const rows = buildAccountActivities(stale, "Bank", [gym], [salary], [], topUps);
    expect(rows[0]?.runningBalance).toBe(ledgerBalance + 24500);
    const replayed = buildAccountActivities(
      { ...stale, currentBalance: undefined },
      "Bank",
      [gym],
      [salary],
      [],
      topUps
    );
    rows.forEach((row, i) => {
      expect(roundTo2((row.runningBalance ?? 0) - (replayed[i]?.runningBalance ?? 0))).toBe(24500);
    });
  });

  it("agrees with the full-ledger replay on every row once the balance is rebuilt", () => {
    const rebuilt = { ...stale, currentBalance: computeBankBalance(stale, [gym], [salary], [], topUps) };
    const anchored = buildAccountActivities(rebuilt, "Bank", [gym], [salary], [], topUps);
    const replayed = buildAccountActivities(
      { ...rebuilt, currentBalance: undefined },
      "Bank",
      [gym],
      [salary],
      [],
      topUps
    );
    expect(anchored.map((row) => row.runningBalance)).toEqual(replayed.map((row) => row.runningBalance));
    expect(anchored[0]?.runningBalance).toBe(ledgerBalance);
    expect(anchored[anchored.length - 1]?.runningBalance).toBe(60000);
  });
});

function roundTo2(value: number) {
  return Math.round(value * 100) / 100;
}

describe("computeOutstandingCredit", () => {
  const card: Account = {
    id: "slice",
    name: "Slice",
    typeId: "credit-type",
    billGenerationDay: 21,
    creditLimit: 100000,
  };

  function expenseOf(amount: number, date: string): Expense {
    return {
      amount,
      category: "Shopping",
      note: "",
      date,
      month: date.slice(0, 7),
      accountId: "slice",
      createdAt: null,
    };
  }

  /** Statement for the closed 22 Jul → 21 Aug window. */
  function openBill(overrides: Partial<OpenCreditBillSlice> = {}): OpenCreditBillSlice {
    return {
      id: "bill-aug",
      accountId: "slice",
      status: "UPCOMING",
      statementAmount: 18264,
      amountPaid: 0,
      statementDate: "2026-08-21",
      billingPeriodStart: "2026-07-22",
      billingPeriodEnd: "2026-08-21",
      ...overrides,
    };
  }

  const cycleExpenses: Expense[] = [
    expenseOf(17764, "2026-08-10"),
    expenseOf(500, "2026-08-21"),
    expenseOf(200, "2026-08-22"),
  ];

  it("keeps an unpaid statement in outstanding and bills the close date only once", () => {
    const result = computeOutstandingCredit(
      card,
      cycleExpenses,
      [],
      [openBill()],
      "2026-08-22"
    );
    expect(result.statementDue).toBe(18264);
    expect(result.unbilledSpend).toBe(200);
    expect(result.totalOutstanding).toBe(18464);
    expect(result.availableCredit).toBe(99800);
  });

  it("drops the statement from outstanding once the bill is paid", () => {
    const result = computeOutstandingCredit(
      card,
      cycleExpenses,
      [],
      [openBill({ status: "PAID", amountPaid: 18264 })],
      "2026-08-22"
    );
    expect(result.statementDue).toBe(0);
    expect(result.unbilledSpend).toBe(200);
    expect(result.totalOutstanding).toBe(200);
  });

  it("resets the cycle to zero on the close date and keeps the statement due", () => {
    const result = computeOutstandingCredit(
      card,
      [expenseOf(17764, "2026-08-10"), expenseOf(500, "2026-08-21")],
      [],
      [openBill()],
      "2026-08-21"
    );
    expect(result.usedThisCycle).toBe(0);
    expect(result.unbilledSpend).toBe(0);
    expect(result.totalOutstanding).toBe(18264);
  });

  it("uses the settled amount for a partial payment plus later unbilled spend", () => {
    const result = computeOutstandingCredit(
      card,
      [expenseOf(17764, "2026-08-10"), expenseOf(200, "2026-08-22")],
      [],
      [
        openBill({
          status: "PARTIALLY_PAID",
          statementAmount: 17764,
          amountPaid: 13764,
        }),
      ],
      "2026-08-22"
    );
    expect(result.statementDue).toBe(4000);
    expect(result.unbilledSpend).toBe(200);
    expect(result.totalOutstanding).toBe(4200);
  });

  it("does not let a statement payment wipe later unbilled spend", () => {
    const payments: AccountPayment[] = [
      {
        id: "pay-statement",
        fromAccountId: "bank-1",
        toAccountId: "slice",
        amount: 18264,
        date: "2026-08-22",
      },
    ];
    const result = computeOutstandingCredit(
      card,
      cycleExpenses,
      payments,
      [
        openBill({
          status: "PAID",
          amountPaid: 18264,
          paymentIds: ["pay-statement"],
        }),
      ],
      "2026-08-22"
    );
    expect(result.statementDue).toBe(0);
    expect(result.unbilledSpend).toBe(200);
    expect(result.totalOutstanding).toBe(200);
  });

  it("settles a statement from an unlinked payment made after it closed", () => {
    const payments: AccountPayment[] = [
      {
        id: "pay-legacy",
        fromAccountId: "bank-1",
        toAccountId: "slice",
        amount: 18264,
        date: "2026-08-22",
      },
    ];
    const result = computeOutstandingCredit(
      card,
      cycleExpenses,
      payments,
      [openBill()],
      "2026-08-22"
    );
    expect(result.statementDue).toBe(0);
    expect(result.unbilledSpend).toBe(200);
  });

  it("keeps closed-cycle spend in outstanding after the statement is cancelled", () => {
    const result = computeOutstandingCredit(
      card,
      cycleExpenses,
      [],
      [openBill({ status: "CANCELLED", amountPaid: 0 })],
      "2026-08-22"
    );
    expect(result.statementDue).toBe(0);
    expect(result.totalOutstanding).toBe(18464);
  });
});

/**
 * SPENDLY-385: correcting a bill payment's source is an in-place edit of
 * `fromAccountId`. Bank balances are derived from payment rows, so the edit
 * alone must move the debit — no compensating row, no double count.
 */
describe("bill payment source correction", () => {
  const bank = (id: string): Account => ({
    id,
    name: id.toUpperCase(),
    typeId: "bank-type",
    openingBalance: 10000,
    balanceInitialized: true,
    balanceAsOfDate: "2026-09-01",
  });
  const hdfc = bank("hdfc");
  const sbi = bank("sbi");
  const recorded: AccountPayment = {
    id: "pay-1",
    fromAccountId: "hdfc",
    toAccountId: "card-1",
    amount: 730,
    date: "2026-09-17",
    sourceType: "account",
    creditCardBillId: "bill-1",
    billAppliedAmount: 730,
  };
  const balances = (payments: AccountPayment[]) => [
    computeBankBalance(hdfc, [], [], payments, [], [], [], [], [], [], "2026-10-01"),
    computeBankBalance(sbi, [], [], payments, [], [], [], [], [], [], "2026-10-01"),
  ];

  it("moves the debit from the wrong bank to the right one", () => {
    expect(balances([recorded])).toEqual([9270, 10000]);
    expect(balances([{ ...recorded, fromAccountId: "sbi" }])).toEqual([10000, 9270]);
  });

  it("debits no tracked bank once the payment is external", () => {
    expect(
      balances([{ ...recorded, fromAccountId: "external", sourceType: "external" }])
    ).toEqual([10000, 10000]);
  });
});

describe("previewBalanceAfterTransaction uses the stored balance (SPENDLY-584)", () => {
  const TODAY = "2026-10-24";
  const sbi: Account = {
    id: "sbi",
    name: "State Bank of India",
    typeId: "bank-type",
    openingBalance: 20_000,
    currentBalance: 1072,
    balanceInitialized: true,
  };
  const wallet: Account = {
    id: "wallet",
    name: "Wallet",
    typeId: "cash-type",
    openingBalance: 0,
    currentBalance: 450,
    balanceInitialized: true,
  };
  const card: Account = {
    id: "slice",
    name: "Slice",
    typeId: "credit-type",
    billGenerationDay: 21,
    creditLimit: 100000,
    currentOutstanding: 200,
    balanceInitialized: true,
  };

  function row(
    amount: number,
    accountId: string,
    id: string,
    date = "2026-10-20"
  ): Expense {
    return {
      id,
      amount,
      category: "Food",
      note: "",
      date,
      month: date.slice(0, 7),
      accountId,
      createdAt: null,
    };
  }

  // Only the newest page is loaded: a replay from openingBalance would see
  // just this ₹789 and land on 20,000 − 789 − 100 = 19,111, not the truth.
  const loadedPage = [row(789, "sbi", "e-new")];

  function preview(
    account: Account,
    typeName: string,
    type: "expense" | "income",
    amount: number,
    expenses: Expense[] = loadedPage,
    extra: { excludeId?: string; options?: Parameters<typeof previewBalanceAfterTransaction>[16] } = {}
  ) {
    return previewBalanceAfterTransaction(
      account,
      typeName,
      expenses,
      [],
      type,
      amount,
      [],
      [],
      [],
      extra.excludeId,
      [],
      [],
      [],
      [],
      [],
      TODAY,
      extra.options
    );
  }

  it("a ₹100 expense against a ₹1,072 bank balance previews ₹972, ignoring the partial ledger", () => {
    expect(preview(sbi, "Bank", "expense", 100, loadedPage, { options: { ledgerComplete: false } })).toBe(972);
    expect(preview(sbi, "Bank", "expense", 100)).toBe(972);
  });

  it("uses the same rule for cash accounts", () => {
    expect(preview(wallet, "Cash", "expense", 100)).toBe(350);
  });

  it("adds income to the stored balance", () => {
    expect(preview(sbi, "Bank", "income", 500)).toBe(1572);
  });

  it("editing an expense on the same account reverses the original amount first", () => {
    // Stored 1,072 already includes the ₹789; editing it to ₹800 nets −11.
    expect(
      preview(sbi, "Bank", "expense", 800, loadedPage, {
        excludeId: "e-new",
        options: { editing: { kind: "expense", accountId: "sbi", amount: 789, date: "2026-10-20" } },
      })
    ).toBe(1061);
  });

  it("editing an income on the same account reverses the original amount first", () => {
    expect(
      preview(sbi, "Bank", "income", 300, [], {
        options: { editing: { kind: "income", accountId: "sbi", amount: 500, date: "2026-10-20" } },
      })
    ).toBe(872);
  });

  it("an edit moving a row from another account only applies the new amount", () => {
    expect(
      preview(wallet, "Cash", "expense", 100, loadedPage, {
        excludeId: "e-new",
        options: { editing: { kind: "expense", accountId: "sbi", amount: 789, date: "2026-10-20" } },
      })
    ).toBe(350);
  });

  it("switching accounts gives each account its own result for the same draft", () => {
    const results = [
      preview(sbi, "Bank", "expense", 100),
      preview(wallet, "Cash", "expense", 100),
      preview(sbi, "Bank", "expense", 100),
    ];
    expect(results).toEqual([972, 350, 972]);
  });

  it("falls back to the full replay when the stored balance is untrusted and the ledger is complete", () => {
    const unseeded: Account = { ...sbi, balanceInitialized: false };
    const flagged: Account = { ...sbi, balanceReconciliationStatus: "needs_reconciliation" };
    expect(preview(unseeded, "Bank", "expense", 100)).toBe(19111);
    expect(preview(flagged, "Bank", "expense", 100, loadedPage, { options: { ledgerComplete: true } })).toBe(19111);
  });

  it("hides the preview when the stored balance is untrusted and the ledger is partial", () => {
    const unseeded: Account = { ...sbi, balanceInitialized: false };
    expect(
      preview(unseeded, "Bank", "expense", 100, loadedPage, { options: { ledgerComplete: false } })
    ).toBeNull();
  });

  describe("balance baseline (SPENDLY-602)", () => {
    const based: Account = { ...sbi, balanceAsOfDate: "2026-09-10" };

    it("a draft dated before the baseline leaves the balance unchanged, as the save does", () => {
      expect(preview(based, "Bank", "expense", 100, [], { options: { draftDate: "2026-09-01" } })).toBe(1072);
    });

    it("a draft on or after the baseline moves it", () => {
      expect(preview(based, "Bank", "expense", 100, [], { options: { draftDate: "2026-09-10" } })).toBe(972);
    });

    it("editing a pre-baseline row to a post-baseline date only applies the new amount", () => {
      expect(
        preview(based, "Bank", "expense", 100, [], {
          options: {
            draftDate: "2026-09-20",
            editing: { kind: "expense", accountId: "sbi", amount: 789, date: "2026-09-01" },
          },
        })
      ).toBe(972);
    });

    it("editing a post-baseline row to a pre-baseline date only reverses the old amount", () => {
      expect(
        preview(based, "Bank", "expense", 100, [], {
          options: {
            draftDate: "2026-09-01",
            editing: { kind: "expense", accountId: "sbi", amount: 789, date: "2026-09-20" },
          },
        })
      ).toBe(1861);
    });
  });

  describe("credit cards keep available-credit semantics", () => {
    const cardSpend = [row(200, "slice", "c-1", "2026-10-22")];

    it("previews limit − unbilled − draft, the figure card detail shows", () => {
      expect(preview(card, "Credit Card", "expense", 100, cardSpend)).toBe(99700);
    });

    it("does not count the row being edited twice", () => {
      expect(
        preview(card, "Credit Card", "expense", 300, cardSpend, { excludeId: "c-1" })
      ).toBe(99700);
    });

    it("switching from bank to card and back keeps each account's semantics", () => {
      const all = [...loadedPage, ...cardSpend];
      expect(preview(sbi, "Bank", "expense", 100, all)).toBe(972);
      expect(preview(card, "Credit Card", "expense", 100, all)).toBe(99700);
      expect(preview(sbi, "Bank", "expense", 100, all)).toBe(972);
    });
  });
});
