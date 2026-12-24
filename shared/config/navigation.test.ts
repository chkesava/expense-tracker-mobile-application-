import { describe, expect, it } from "vitest";
import {
  CORE_NAV_ITEMS,
  INVESTMENT_HUB_TAB_IDS,
  PORTFOLIO_SUB_TAB_IDS,
  parsePortfolioSubTab,
  LEDGER_GROUPS,
  LEDGER_HUB_TAB_IDS,
  LEDGER_SECTIONS,
  visibleLedgerSections,
  isAccountDetailRoute,
  isDashboardRoute,
  isNavItemActive,
  ownsAppBar,
  resolveAndroidBackAction,
  resolveLegacyLedgerTabRoute,
  resolvePrimaryTabId,
} from "./navigation";

describe("resolveAndroidBackAction", () => {
  it("asks for exit confirmation on the start destination", () => {
    expect(resolveAndroidBackAction("/dashboard")).toBe("exit");
    expect(resolveAndroidBackAction("/(app)/dashboard")).toBe("exit");
    expect(resolveAndroidBackAction("/")).toBe("exit");
  });

  it("pops out of stack sub-screens", () => {
    expect(resolveAndroidBackAction("/settings")).toBe("pop");
    expect(resolveAndroidBackAction("/settings/privacy")).toBe("pop");
    expect(resolveAndroidBackAction("/fees")).toBe("pop");
    expect(resolveAndroidBackAction("/decisions")).toBe("pop");
    expect(resolveAndroidBackAction("/decisions/abc")).toBe("pop");
    expect(resolveAndroidBackAction("/decisions/edit?id=abc")).toBe("pop");
    expect(resolveAndroidBackAction("/fees")).toBe("pop");
    expect(resolveAndroidBackAction("/fees/expense__abc")).toBe("pop");
    expect(resolveAndroidBackAction("/app-selector")).toBe("pop");
    expect(resolveAndroidBackAction("/accounts/abc123")).toBe("pop");
    expect(resolveAndroidBackAction("/transactions/exp-1")).toBe("pop");
    expect(resolveAndroidBackAction("/runway/sources")).toBe("pop");
    expect(resolveAndroidBackAction("/runway")).toBe("pop");
    expect(resolveAndroidBackAction("/calendar")).toBe("pop");
    expect(resolveAndroidBackAction("/what-if")).toBe("pop");
    expect(resolveAndroidBackAction("/inbox")).toBe("pop");
    expect(resolveAndroidBackAction("/what-if/abc")).toBe("pop");
    expect(resolveAndroidBackAction("/what-if/edit?template=salary")).toBe("pop");
    expect(resolveAndroidBackAction("/goals/optimizer")).toBe("pop");
    // SPENDLY-608: the Goals list and a goal's page.
    expect(resolveAndroidBackAction("/goals")).toBe("pop");
    expect(resolveAndroidBackAction("/goals/abc")).toBe("pop");
    expect(resolveAndroidBackAction("/group-funds/f1")).toBe("pop");
    // Group Loan Phase 4E: the loan overview is a further nested route under the same prefix.
    expect(resolveAndroidBackAction("/group-funds/f1/loan")).toBe("pop");
    // SPENDLY-290: the tax center and a year's section.
    expect(resolveAndroidBackAction("/tax")).toBe("pop");
    expect(resolveAndroidBackAction("/tax/2025-26/income")).toBe("pop");
    expect(resolveAndroidBackAction("/tax/2025-26/documents")).toBe("pop");
    expect(resolveAndroidBackAction("/tax/2025-26/tds")).toBe("pop");
    expect(resolveAndroidBackAction("/tax/2025-26/deductions")).toBe("pop");
    expect(resolveAndroidBackAction("/tax/2025-26/payments")).toBe("pop");
    expect(resolveAndroidBackAction("/tax/2025-26/capital-gains")).toBe("pop");
    expect(resolveAndroidBackAction("/tax/2025-26/estimate")).toBe("pop");
    expect(resolveAndroidBackAction("/goals/analytics")).toBe("pop");
    // SPENDLY-574 spending drill-downs.
    expect(resolveAndroidBackAction("/spending?month=2026-10")).toBe("pop");
    expect(resolveAndroidBackAction("/spending/Home%20%26%20Household?month=2026-10")).toBe("pop");
    // SPENDLY-575 budget drill-downs.
    expect(resolveAndroidBackAction("/budgets?month=2026-10")).toBe("pop");
    expect(resolveAndroidBackAction("/budgets/Food?month=2026-10&sub=Groceries")).toBe("pop");
    // SPENDLY-576 transactions list.
    expect(resolveAndroidBackAction("/transactions?month=2026-10&tab=transfers")).toBe("pop");
    // SPENDLY-578 spending trends.
    expect(resolveAndroidBackAction("/trends?month=2026-10&gran=weekly")).toBe("pop");
    // SPENDLY-579 subcategory detail.
    expect(resolveAndroidBackAction("/spending/Food/Groceries?month=2026-10&tab=merchants")).toBe("pop");
    // SPENDLY-580 highest spending categories.
    expect(resolveAndroidBackAction("/top-categories?month=2026-10&period=this_year")).toBe("pop");
    expect(resolveAndroidBackAction("/screener")).toBe("pop");
    // SPENDLY-334: salary dashboard.
    expect(resolveAndroidBackAction("/salary")).toBe("pop");
    // SPENDLY-334: intelligence hub.
    expect(resolveAndroidBackAction("/intelligence")).toBe("pop");
    // SPENDLY-582 recurring expenses.
    expect(resolveAndroidBackAction("/recurring")).toBe("pop");
    expect(resolveAndroidBackAction("/recurring/sub-1")).toBe("pop");
  });

  it("pops out of screens that used to fall through to the navigator", () => {
    // `/add` and a bill detail reached from a deep link had no rule, so back
    // could exit the app instead of returning to the shell.
    expect(resolveAndroidBackAction("/add")).toBe("pop");
    expect(resolveAndroidBackAction("/credit-card-bills/bill-1")).toBe("pop");
  });

  it("returns to the start destination from secondary tabs", () => {
    expect(resolveAndroidBackAction("/ledger")).toBe("home");
    expect(resolveAndroidBackAction("/ledger?tab=subscriptions")).toBe("home");
    expect(resolveAndroidBackAction("/vaults")).toBe("home");
    expect(resolveAndroidBackAction("/vaults?tab=splits")).toBe("home");
    expect(resolveAndroidBackAction("/investments")).toBe("home");
    expect(resolveAndroidBackAction("/investments?tab=sip")).toBe("home");
    expect(resolveAndroidBackAction("/insights")).toBe("home");
  });

  it("defers to the navigator for anything unrecognised", () => {
    expect(resolveAndroidBackAction("/some-future-screen")).toBe("default");
  });
});

describe("isNavItemActive", () => {
  it("matches home/dashboard paths", () => {
    expect(isNavItemActive("/dashboard", "home")).toBe(true);
    expect(isNavItemActive("/calendar", "calendar")).toBe(true);
    expect(isNavItemActive("/calendar", "ledger")).toBe(false);
    expect(isNavItemActive("/what-if", "whatIf")).toBe(true);
    expect(isNavItemActive("/what-if/abc", "whatIf")).toBe(true);
    expect(isNavItemActive("/what-if", "calendar")).toBe(false);
    expect(isNavItemActive("/intelligence", "intelligence")).toBe(true);
    expect(isNavItemActive("/intelligence", "insights")).toBe(false);
    expect(isNavItemActive("/(app)/dashboard", "home")).toBe(true);
    expect(isNavItemActive("/", "home")).toBe(true);
    expect(isNavItemActive("/(app)", "home")).toBe(true);
    expect(isNavItemActive("/ledger", "home")).toBe(false);
  });

  it("matches ledger and sub-routes", () => {
    expect(isNavItemActive("/ledger", "ledger")).toBe(true);
    expect(isNavItemActive("/(app)/ledger", "ledger")).toBe(true);
    expect(isNavItemActive("/expenses", "ledger")).toBe(true);
    expect(isNavItemActive("/(app)/subscriptions", "ledger")).toBe(true);
    expect(isNavItemActive("/cards", "ledger")).toBe(true);
  });

  it("matches vaults", () => {
    expect(isNavItemActive("/vaults", "vaults")).toBe(true);
    expect(isNavItemActive("/(app)/vaults", "vaults")).toBe(true);
    expect(isNavItemActive("/vaults?tab=splits", "vaults")).toBe(true);
    expect(isNavItemActive("/dashboard", "vaults")).toBe(false);
  });

  it("matches investments and does not treat it as ledger", () => {
    expect(isNavItemActive("/investments", "investments")).toBe(true);
    expect(isNavItemActive("/(app)/investments", "investments")).toBe(true);
    expect(isNavItemActive("/investments?tab=portfolio", "investments")).toBe(true);
    expect(isNavItemActive("/investments", "ledger")).toBe(false);
    expect(isNavItemActive("/ledger", "investments")).toBe(false);
  });

  it("matches insights", () => {
    expect(isNavItemActive("/insights", "insights")).toBe(true);
    expect(isNavItemActive("/(app)/insights", "insights")).toBe(true);
    expect(isNavItemActive("/analytics", "insights")).toBe(true);
  });

  it("matches settings", () => {
    expect(isNavItemActive("/settings", "settings")).toBe(true);
    expect(isNavItemActive("/(app)/settings", "settings")).toBe(true);
    expect(isNavItemActive("/settings/privacy", "settings")).toBe(true);
  });

  it("keeps ledger as the internal route and shows Money", () => {
    const ledger = CORE_NAV_ITEMS.find((item) => item.id === "ledger");
    expect(ledger?.path).toBe("/ledger");
    expect(ledger?.translationKey).toBe("nav_money");
    expect(ledger?.label).toBe("Money");
    expect(ledger?.mobileLabel).toBe("Money");
  });

  it("exposes investments as a feature-flagged bottom-nav hub", () => {
    const investments = CORE_NAV_ITEMS.find((item) => item.id === "investments");
    expect(investments?.path).toBe("/investments");
    expect(investments?.label).toBe("Investments");
    expect(investments?.includeInBottomNav).toBe(true);
    expect(investments?.requiresInvestmentsFeature).toBe(true);
  });

  it("remaps legacy ledger tabs onto the vaults and investments hubs", () => {
    expect(resolveLegacyLedgerTabRoute("splits")).toBe("/vaults?tab=splits");
    expect(resolveLegacyLedgerTabRoute("spaces")).toBe("/vaults?tab=spaces");
    expect(resolveLegacyLedgerTabRoute("travel")).toBe("/vaults?tab=travel");
    expect(resolveLegacyLedgerTabRoute("collect")).toBe("/vaults?tab=collect");
    expect(resolveLegacyLedgerTabRoute("investments")).toBe("/investments");
    expect(resolveLegacyLedgerTabRoute("portfolio")).toBe("/investments?tab=portfolio");
    expect(resolveLegacyLedgerTabRoute("sip")).toBe("/investments?tab=sip");
    expect(resolveLegacyLedgerTabRoute("subscriptions")).toBe(null);
    expect(resolveLegacyLedgerTabRoute(undefined)).toBe(null);
  });

  it("matches admin", () => {
    expect(isNavItemActive("/admin", "admin")).toBe(true);
    expect(isNavItemActive("/(app)/admin", "admin")).toBe(true);
  });
});

describe("isAccountDetailRoute", () => {
  it("matches an account id and ignores the accounts list hub", () => {
    expect(isAccountDetailRoute("/accounts/abc123")).toBe(true);
    expect(isAccountDetailRoute("/(app)/accounts/abc123")).toBe(true);
    expect(isAccountDetailRoute("/accounts")).toBe(false);
    expect(isAccountDetailRoute("/ledger")).toBe(false);
  });
});

describe("ownsAppBar (SPENDLY-566)", () => {
  it("covers the dashboard and account detail, nothing else", () => {
    expect(isDashboardRoute("/dashboard")).toBe(true);
    expect(isDashboardRoute("/(app)/dashboard")).toBe(true);
    expect(isDashboardRoute("/ledger")).toBe(false);
    expect(ownsAppBar("/dashboard")).toBe(true);
    expect(ownsAppBar("/accounts/abc123")).toBe(true);
    expect(ownsAppBar("/accounts")).toBe(false);
    expect(ownsAppBar("/insights")).toBe(false);
  });
});

describe("resolvePrimaryTabId", () => {
  it("maps each primary tab route to its section id", () => {
    expect(resolvePrimaryTabId("/dashboard")).toBe("home");
    expect(resolvePrimaryTabId("/")).toBe("home");
    expect(resolvePrimaryTabId("/(app)/dashboard")).toBe("home");
    expect(resolvePrimaryTabId("/ledger")).toBe("ledger");
    expect(resolvePrimaryTabId("/vaults")).toBe("vaults");
    expect(resolvePrimaryTabId("/investments")).toBe("investments");
    expect(resolvePrimaryTabId("/insights")).toBe("insights");
  });

  it("keeps the tab identity when a hub sub-tab is selected", () => {
    expect(resolvePrimaryTabId("/vaults?tab=splits")).toBe("vaults");
    expect(resolvePrimaryTabId("/investments?tab=portfolio")).toBe("investments");
  });

  it("opts sub-screens out of tab swiping", () => {
    expect(resolvePrimaryTabId("/accounts/abc123")).toBeNull();
    expect(resolvePrimaryTabId("/settings")).toBeNull();
    expect(resolvePrimaryTabId("/settings/privacy")).toBeNull();
    expect(resolvePrimaryTabId("/fees")).toBeNull();
    expect(resolvePrimaryTabId("/add")).toBeNull();
    expect(resolvePrimaryTabId("/credit-card-bills/xyz")).toBeNull();
  });

  it("agrees with the bottom-nav order used for swiping", () => {
    const swipeOrder = CORE_NAV_ITEMS.filter((item) => item.includeInBottomNav).map(
      (item) => item.id
    );
    expect(swipeOrder).toEqual(["home", "ledger", "vaults", "investments", "insights"]);
  });
});

describe("Money hub sections", () => {
  it("covers every hub tab exactly once", () => {
    const ids = LEDGER_SECTIONS.map((section) => section.id);
    expect([...ids].sort()).toEqual([...LEDGER_HUB_TAB_IDS].sort());
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("puts every section in a real group", () => {
    const groupIds = new Set(LEDGER_GROUPS.map((group) => group.id));
    for (const section of LEDGER_SECTIONS) {
      expect(groupIds.has(section.group)).toBe(true);
    }
  });

  it("leaves no group without sections", () => {
    for (const group of LEDGER_GROUPS) {
      const members = LEDGER_SECTIONS.filter(
        (section) => section.group === group.id
      );
      expect(members.length).toBeGreaterThan(0);
    }
  });

  it("shows Tax & ITR only while the tax center is on (SPENDLY-733)", () => {
    const on = visibleLedgerSections({ taxCenter: true }).map((s) => s.id);
    const off = visibleLedgerSections({ taxCenter: false }).map((s) => s.id);
    expect(on).toContain("tax");
    expect(off).not.toContain("tax");
    expect(off).toEqual(on.filter((id) => id !== "tax"));
    expect(LEDGER_SECTIONS.find((s) => s.id === "tax")).toMatchObject({ group: "tax", label: "Tax & ITR" });
    // The year screens are stack screens over the hub: back pops to it.
    expect(resolveAndroidBackAction("/tax/2025-26/income")).toBe("pop");
  });
});

describe("Investments hub tabs (SPENDLY-645)", () => {
  it("includes the Markets tab next to Stocks", () => {
    expect(INVESTMENT_HUB_TAB_IDS).toEqual(["investments", "markets", "portfolio", "sip", "epf"]);
    expect(isNavItemActive("/investments?tab=markets", "investments")).toBe(true);
    expect(resolveAndroidBackAction("/investments?tab=markets")).toBe("home");
  });

  it("parses the Stocks sub-tab deep link and ignores unknown values", () => {
    expect(PORTFOLIO_SUB_TAB_IDS).toContain("history");
    expect(PORTFOLIO_SUB_TAB_IDS).toContain("watchlist");
    expect(parsePortfolioSubTab("history")).toBe("history");
    expect(parsePortfolioSubTab("watchlist")).toBe("watchlist");
    expect(parsePortfolioSubTab("alerts")).toBe("alerts");
    expect(parsePortfolioSubTab("bogus")).toBeNull();
    expect(parsePortfolioSubTab(undefined)).toBeNull();
  });
});
