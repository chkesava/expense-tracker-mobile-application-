import { useEffect } from "react";
import { ActivityIndicator, Platform, StyleSheet, View } from "react-native";
import { Redirect, Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";

import { AddActionSheet } from "@/components/AddActionSheet";
import { AddTransactionModal } from "@/components/AddTransactionModal";
import { CalendarNotificationSync } from "@/components/calendar/CalendarNotificationSync";
import { GoalReminderSync } from "@/components/goals/GoalReminderSync";
import { GlobalAddModals } from "@/components/GlobalAddModals";
import { GlobalSearchModal } from "@/components/search/GlobalSearchModal";
import { BottomNav } from "@/components/BottomNav";
import { Header } from "@/components/Header";
import { MaintenanceScreen } from "@/components/MaintenanceScreen";
import { MobileActionDock } from "@/components/MobileActionDock";
import { PrivacyLock } from "@/components/PrivacyLock";
import { DesktopSidebar } from "@/components/navigation/DesktopSidebar";
import { TabSwipeArea } from "@/components/navigation/TabSwipeArea";
import { GlassBlurScope, GlassBlurTarget } from "@/components/ui/GlassSurface";
import { OverlayProvider } from "@gluestack-ui/core/overlay/creator";
import { NavigationBar } from "expo-navigation-bar";
import { navigationBarStyleFor } from "@/lib/navigationBarStyle";
import { themeUsesDarkPalette } from "@/theme/tokens";
import { SetupWizardModal } from "@/components/onboarding/SetupWizardModal";
import { useAndroidBackHandler } from "@/hooks/useAndroidBackHandler";
import { useAppShortcutHandler } from "@/hooks/useAppShortcutHandler";
import { useNavigationStateRestoration } from "@/hooks/useNavigationStateRestoration";
import { useNotificationTapRouting } from "@/hooks/useNotificationTapRouting";
import { usePushRegistration } from "@/hooks/usePushRegistration";
import { useRecurringSync } from "@/hooks/useRecurringSync";
import { useResponsiveLayout } from "@/hooks/useResponsiveLayout";
import { useUserRole } from "@/hooks/useUserRole";
import { useAuth } from "@/providers/AuthProvider";
import { BottomChromeProvider } from "@/components/layout/BottomChromeProvider";
import { RemindersInboxProvider } from "@/providers/RemindersInboxProvider";
import { SpendlyUIScope } from "@/components/layout/SpendlyUIScope";
import { BorrowingsReceivablesProvider } from "@/providers/BorrowingsReceivablesProvider";
import { ExpenseReferenceDataProvider } from "@/providers/ExpenseReferenceDataProvider";
import { FinanceDataProvider } from "@/providers/FinanceDataProvider";
import { CreditCardBillsProvider } from "@/providers/CreditCardBillsProvider";
import { LedgerStateProvider } from "@/providers/LedgerStateProvider";
import { ModalProvider, useModalActions } from "@/providers/ModalProvider";
import { SetupProgressProvider } from "@/providers/SetupProgressProvider";
import { useSettings } from "@/providers/SettingsProvider";
import { useSystemSettings } from "@/providers/SystemSettingsProvider";
import { ThemeOverride, useRegisterShellTheme, useTheme } from "@/theme/ThemeProvider";
import { SpendlyDesignScope } from "@/components/ui/designScope";
import { SpendlyTamaguiProvider } from "@/components/ui/tamagui";
import { IconSetScope } from "@/components/icons";
import { ToastSheetHost } from "@/lib/toast";
import { AppDialogShellHost } from "@/providers/AppDialogProvider";

function AppShellInner() {
  const { settings } = useSettings();
  const { theme, themeName } = useTheme();
  const { user } = useAuth();
  // SPENDLY-559: desktop web swaps the bottom nav/dock for a left sidebar.
  const { showSidebar } = useResponsiveLayout();

  // Android hardware / gesture Back button behavior
  useAndroidBackHandler();

  // Capture a home-screen shortcut before restoration so the saved route
  // cannot override Add Expense / Accounts / etc.
  useAppShortcutHandler();

  // Route state restoration across sessions, scoped to the signed-in user.
  useNavigationStateRestoration(user?.uid);

  // Bill and calendar reminder taps, including the one that launched the app.
  useNotificationTapRouting();

  // SPENDLY-224: keep this install's push token registered for the signed-in user.
  usePushRegistration();

  // Queue recurring merchants found in the expense list for review.
  useRecurringSync();

  const { setIsGlobalSearchOpen } = useModalActions();

  // SPENDLY-721: global Ctrl+K / ⌘K shortcut on web
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsGlobalSearchOpen(true);
      }
    };
    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, [setIsGlobalSearchOpen]);

  return (
    // The clearance every list pads by has to describe the chrome actually
    // on screen, so the dock's centred FAB is not measured as a bar
    // (SPENDLY-141).
    <BottomChromeProvider navStyle={showSidebar ? "sidebar" : settings.navigationStyle}>
      {/* SPENDLY-569: the app-bar bell's inbox, computed once for the shell. */}
      <RemindersInboxProvider>
      <View style={{ flex: 1, backgroundColor: theme.colors.background }}>
        {/* Gluestack dialogs/sheets portal here: inside every app provider,
            so their content can use them (SPENDLY-154). */}
        <OverlayProvider>
        {/* SPENDLY-154: Android 15 draws a contrast scrim behind the 3-button
            nav bar and picks its tone from the bar style. Follow the Spendly
            theme so dark themes get a dark scrim with light buttons instead
            of a light band under the capsule. The prop names the *button*
            colour; see lib/navigationBarStyle (SPENDLY-174). Android-only. */}
        <NavigationBar style={navigationBarStyleFor(themeUsesDarkPalette(themeName))} />
        {/* SPENDLY-559: the sidebar sits beside the page column; on phones
            the row holds the column alone, so the layout is unchanged. */}
        <View style={styles.shellRow}>
        {showSidebar ? <DesktopSidebar /> : null}
        <View style={styles.pageColumn}>
        <Header />
        {/* SPENDLY-161/170: the glass nav/dock blur whatever scrolls in the
            target. The scope wraps the chrome too, or it can't find it. */}
        <GlassBlurScope>
        <GlassBlurTarget>
        <TabSwipeArea>
          <Stack
            screenOptions={{
              headerShown: false,
              contentStyle: { backgroundColor: theme.colors.background },
              animation: "fade_from_bottom",
            }}
          >
            <Stack.Screen name="index" />
            <Stack.Screen
              name="dashboard"
              options={{
                animation: "fade",
              }}
            />
            <Stack.Screen
              name="ledger"
              options={{
                animation: "fade",
              }}
            />
            <Stack.Screen
              name="insights"
              options={{
                animation: "fade",
              }}
            />
            <Stack.Screen
              name="vaults"
              options={{
                animation: "fade",
              }}
            />
            <Stack.Screen
              name="investments"
              options={{
                animation: "fade",
              }}
            />
            <Stack.Screen
              name="settings"
              options={{
                animation: "slide_from_right",
              }}
            />
            <Stack.Screen
              name="decisions/index"
              options={{
                animation: "slide_from_right",
              }}
            />
            <Stack.Screen
              name="decisions/[id]"
              options={{
                animation: "slide_from_right",
              }}
            />
            <Stack.Screen
              name="decisions/insights"
              options={{
                animation: "slide_from_right",
              }}
            />
            <Stack.Screen
              name="decisions/compare"
              options={{
                animation: "slide_from_right",
              }}
            />
            <Stack.Screen
              name="decisions/edit"
              options={{
                animation: "slide_from_right",
              }}
            />
            <Stack.Screen
              name="fees/index"
              options={{
                animation: "slide_from_right",
              }}
            />
            <Stack.Screen
              name="fees/[key]"
              options={{
                animation: "slide_from_right",
              }}
            />
            {/* SPENDLY-290: Tax & ITR Readiness Center (flagged; the screens redirect when off). */}
            <Stack.Screen
              name="tax/index"
              options={{
                animation: "slide_from_right",
              }}
            />
            <Stack.Screen
              name="tax/[fy]/income"
              options={{
                animation: "slide_from_right",
              }}
            />
            {/* SPENDLY-294: advance-tax and self-assessment payments. */}
            <Stack.Screen
              name="tax/[fy]/payments"
              options={{
                animation: "slide_from_right",
              }}
            />
            {/* SPENDLY-295: informational estimate, old vs new regime. */}
            <Stack.Screen
              name="tax/[fy]/estimate"
              options={{
                animation: "slide_from_right",
              }}
            />
            {/* SPENDLY-293: capital gains from portfolio sales and statements. */}
            <Stack.Screen
              name="tax/[fy]/capital-gains"
              options={{
                animation: "slide_from_right",
              }}
            />
            {/* SPENDLY-292: deductions and tax-saving investments. */}
            <Stack.Screen
              name="tax/[fy]/deductions"
              options={{
                animation: "slide_from_right",
              }}
            />
            {/* SPENDLY-291: TDS, Form 16 and the AIS/26AS comparison. */}
            <Stack.Screen
              name="tax/[fy]/tds"
              options={{
                animation: "slide_from_right",
              }}
            />
            {/* SPENDLY-298: the year's tax documents. */}
            <Stack.Screen
              name="tax/[fy]/documents"
              options={{
                animation: "slide_from_right",
              }}
            />
            <Stack.Screen
              name="app-selector"
              options={{
                animation: "slide_from_right",
              }}
            />
            <Stack.Screen
              name="accounts/[id]"
              options={{
                animation: "slide_from_right",
              }}
            />
            <Stack.Screen
              name="credit-card-bills/[id]"
              options={{
                animation: "slide_from_right",
              }}
            />
            {/* SPENDLY dashboard redesign — Total Liabilities breakdown. */}
            <Stack.Screen
              name="liabilities"
              options={{
                animation: "slide_from_right",
              }}
            />
            {/* SPENDLY-687: one Group Fund. */}
            <Stack.Screen
              name="group-funds/[id]"
              options={{
                animation: "slide_from_right",
              }}
            />
            {/* SPENDLY-608: Save Goals list and detail. */}
            <Stack.Screen
              name="goals/index"
              options={{
                animation: "slide_from_right",
              }}
            />
            <Stack.Screen
              name="goals/analytics"
              options={{
                animation: "slide_from_right",
              }}
            />
            <Stack.Screen
              name="goals/[id]"
              options={{
                animation: "slide_from_right",
              }}
            />
            <Stack.Screen
              name="goals/optimizer"
              options={{
                animation: "slide_from_right",
              }}
            />
            <Stack.Screen
              name="calendar/index"
              options={{
                animation: "slide_from_right",
              }}
            />
            <Stack.Screen
              name="what-if/index"
              options={{
                animation: "slide_from_right",
              }}
            />
            <Stack.Screen
              name="what-if/edit"
              options={{
                animation: "slide_from_right",
              }}
            />
            <Stack.Screen
              name="what-if/[id]"
              options={{
                animation: "slide_from_right",
              }}
            />
            <Stack.Screen
              name="runway/index"
              options={{
                animation: "slide_from_right",
              }}
            />
            <Stack.Screen
              name="runway/sources"
              options={{
                animation: "slide_from_right",
              }}
            />
            <Stack.Screen
              name="transactions/index"
              options={{
                animation: "slide_from_right",
              }}
            />
            <Stack.Screen
              name="transactions/[id]"
              options={{
                animation: "slide_from_right",
              }}
            />
            <Stack.Screen
              name="recurring/index"
              options={{
                animation: "slide_from_right",
              }}
            />
            <Stack.Screen
              name="recurring/[id]"
              options={{
                animation: "slide_from_right",
              }}
            />
            <Stack.Screen
              name="top-categories"
              options={{
                animation: "slide_from_right",
              }}
            />
            <Stack.Screen
              name="trends"
              options={{
                animation: "slide_from_right",
              }}
            />
            <Stack.Screen
              name="screener"
              options={{
                animation: "slide_from_right",
              }}
            />
            <Stack.Screen
              name="budgets/index"
              options={{
                animation: "slide_from_right",
              }}
            />
            <Stack.Screen
              name="budgets/[category]"
              options={{
                animation: "slide_from_right",
              }}
            />
            <Stack.Screen
              name="spending/index"
              options={{
                animation: "slide_from_right",
              }}
            />
            <Stack.Screen
              name="spending/[category]/index"
              options={{
                animation: "slide_from_right",
              }}
            />
            <Stack.Screen
              name="spending/[category]/[sub]"
              options={{
                animation: "slide_from_right",
              }}
            />
            <Stack.Screen
              name="merchants/[id]"
              options={{
                animation: "slide_from_right",
              }}
            />
            <Stack.Screen
              name="merchants/index"
              options={{
                animation: "slide_from_right",
              }}
            />
            <Stack.Screen
              name="epf/[establishmentId]"
              options={{
                animation: "slide_from_right",
              }}
            />
            {/* SPENDLY-334: Salary Intelligence dashboard. */}
            <Stack.Screen
              name="salary/index"
              options={{
                animation: "slide_from_right",
              }}
            />
            {/* SPENDLY-334: Intelligence hub: Salary, Decisions, Fees, Calendar, What-If */}
            <Stack.Screen
              name="intelligence/index"
              options={{
                animation: "slide_from_right",
              }}
            />
            <Stack.Screen
              name="add"
              options={{
                animation: "fade_from_bottom",
              }}
            />
            {/* SPENDLY-569: reminders inbox opened from the app-bar bell. */}
            <Stack.Screen
              name="inbox"
              options={{
                animation: "slide_from_right",
              }}
            />
          </Stack>
        </TabSwipeArea>
        </GlassBlurTarget>

        {showSidebar ? null : settings.navigationStyle === "dock" ? <MobileActionDock /> : <BottomNav />}
        </GlassBlurScope>
        </View>
        </View>
        <AddTransactionModal />
        <AddActionSheet />
        <GlobalAddModals />
        <GlobalSearchModal />
        {/* SPENDLY-184: keeps calendar notifications in step with the data */}
        <CalendarNotificationSync />
        <GoalReminderSync />
        <SetupWizardModal />
        </OverlayProvider>
      </View>
      </RemindersInboxProvider>
    </BottomChromeProvider>
  );
}

/**
 * SPENDLY-604: the Expense app renders in the user's Expense palette. One
 * override at the shell covers every screen, the nav, the header, modals,
 * sheets and the Gluestack overlay, without touching the user's saved theme
 * (Ganesh Seva and Nutrition render outside this layout and keep following
 * it). The palette is dark unless a light one is picked (SPENDLY-677).
 */
export default function AppLayout() {
  // SPENDLY-618: the user's Expense palette (Midnight Slate by default).
  const { expensePalette } = useTheme();
  // Root-level alerts and toasts render above this layout; match them too.
  useRegisterShellTheme(expensePalette);
  return (
    <ThemeOverride themeName={expensePalette}>
      <StatusBar style={themeUsesDarkPalette(expensePalette) ? "light" : "dark"} />
      <ProtectedAppLayout />
    </ThemeOverride>
  );
}

/**
 * Protected app shell — auth + maintenance + privacy lock + finance data + product navigation.
 */
function ProtectedAppLayout() {
  const { theme } = useTheme();
  const { user, loading: authLoading } = useAuth();
  const { settings, loading: settingsLoading } = useSystemSettings();
  const { isAdmin, loading: roleLoading } = useUserRole();

  if (!user) {
    if (authLoading) {
      return (
        <View
          style={{
            flex: 1,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: theme.colors.background,
          }}
        >
          <ActivityIndicator color={theme.colors.primary} />
        </View>
      );
    }
    return <Redirect href="/(auth)/login" />;
  }

  if (settings.maintenanceMode && !isAdmin && !roleLoading && !settingsLoading) {
    return <MaintenanceScreen />;
  }

  return (
    <PrivacyLock>
      {/* SPENDLY-776: Tamagui/Iconoir scope, Expense only. Ganesh Seva and
          Nutrition Tracker mount neither this layout nor these providers,
          so they are unaffected — see docs/ui-modernization/TAMAGUI_DESIGN_SYSTEM.md §3. */}
      <SpendlyTamaguiProvider>
        <SpendlyDesignScope scope="tamagui">
          <IconSetScope set="iconoir">
            <SpendlyUIScope>
              <FinanceDataProvider>
                <ExpenseReferenceDataProvider>
                  <BorrowingsReceivablesProvider>
                    <CreditCardBillsProvider>
                      <ModalProvider>
                        <SetupProgressProvider>
                          <LedgerStateProvider>
                            <AppShellInner />
                            {/* SPENDLY-777 hotfix: lib/toast.tsx's own
                                viewport renders as a sibling of the router
                                outlet in app/_layout.tsx, outside this
                                SpendlyDesignScope boundary, so it could
                                never see scope === 'tamagui' — toasts
                                always rendered via the legacy Gluestack
                                path regardless of which screen was active.
                                Reusing the existing SPENDLY-708 host-
                                registration mechanism (built for exactly
                                this "draw it somewhere other than the
                                default root view" problem) rather than
                                inventing a new one: this host registers
                                once, for the Expense session's lifetime,
                                and becomes the active one whenever no
                                sheet's own ToastSheetHost has registered on
                                top of it — so SPENDLY-708's sheet-routing
                                behaviour is unchanged. */}
                            <ToastSheetHost />
                            {/* SPENDLY-778: same problem/fix as the
                                ToastSheetHost above — AppDialogProvider
                                (appDialog.alert/show/actionMenu, 54+ call
                                sites) is also mounted at the app root,
                                outside this scope boundary, so its own
                                Dialog/ActionMenuSheet render could never
                                see scope === 'tamagui' either. Confirmed
                                live: a delete-transaction confirm rendered
                                the legacy Gluestack dialog on an Expense
                                screen. This host takes over drawing it
                                while the Expense shell is mounted;
                                app/payment/[slug].tsx (the one screen
                                outside this shell that still calls
                                appDialog) keeps using the root-level
                                fallback render. */}
                            <AppDialogShellHost />
                          </LedgerStateProvider>
                        </SetupProgressProvider>
                      </ModalProvider>
                    </CreditCardBillsProvider>
                  </BorrowingsReceivablesProvider>
                </ExpenseReferenceDataProvider>
              </FinanceDataProvider>
            </SpendlyUIScope>
          </IconSetScope>
        </SpendlyDesignScope>
      </SpendlyTamaguiProvider>
    </PrivacyLock>
  );
}

const styles = StyleSheet.create({
  shellRow: { flex: 1, flexDirection: "row" },
  pageColumn: { flex: 1 },
});
