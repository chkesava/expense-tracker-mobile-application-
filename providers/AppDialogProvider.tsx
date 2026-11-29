import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import {
  ActionMenuSheet,
  type ActionMenuItem,
} from "@/components/common/ActionMenuSheet";
import { Dialog, type DialogAction } from "@/components/common/Dialog";
import { ShellThemeScope } from "@/theme/ThemeProvider";
import {
  mapActionMenuItems,
  mapAlertButtonsToDialogActions,
  registerAppDialogHost,
  type AppDialogActionMenuOptions,
  type AppDialogAlertOptions,
} from "@/lib/appDialog";

type AlertState = {
  title: string;
  message?: string;
  actions: DialogAction[];
  dismissible: boolean;
  actionsLayout?: "row" | "stacked";
};

type MenuState = {
  title: string;
  actions: ActionMenuItem[];
};

type AppDialogRenderState = {
  alertState: AlertState | null;
  menuState: MenuState | null;
  closeAlert: () => void;
  closeMenu: () => void;
};

const AppDialogRenderContext = createContext<AppDialogRenderState | undefined>(undefined);

/**
 * SPENDLY-778: whether `AppDialogShellHost` (mounted inside the Expense
 * shell, inside `SpendlyDesignScope`) has taken over drawing the alert/
 * menu — same problem and fix shape as SPENDLY-708/777's toast host.
 * `AppDialogProvider` is mounted at the app root (app/_layout.tsx), as a
 * sibling of the router outlet, so the Dialog/ActionMenuSheet it renders
 * directly could never see `designScope === 'tamagui'` no matter which
 * screen was active — confirmed live (a delete-transaction confirm
 * rendered the legacy Gluestack dialog while on an Expense screen).
 * `app/payment/[slug].tsx` is the one screen outside the Expense shell
 * that still calls `appDialog`, so the root-level render stays mounted as
 * the fallback for it, rather than being removed outright.
 */
const AppDialogShellActiveContext = createContext<
  { active: boolean; setActive: (next: boolean) => void } | undefined
>(undefined);

export function AppDialogProvider({ children }: { children: ReactNode }) {
  const [alertState, setAlertState] = useState<AlertState | null>(null);
  const [menuState, setMenuState] = useState<MenuState | null>(null);
  const [shellHostActive, setShellHostActive] = useState(false);

  const closeAlert = useCallback(() => setAlertState(null), []);
  const closeMenu = useCallback(() => setMenuState(null), []);

  const showAlert = useCallback(
    (options: AppDialogAlertOptions) => {
      setAlertState({
        title: options.title,
        message: options.message,
        dismissible: options.dismissible ?? true,
        actionsLayout: options.actionsLayout,
        actions: mapAlertButtonsToDialogActions(options.buttons, () => setAlertState(null)),
      });
    },
    []
  );

  const showActionMenu = useCallback((options: AppDialogActionMenuOptions) => {
    setMenuState({
      title: options.title,
      actions: mapActionMenuItems(options.actions),
    });
  }, []);

  const host = useMemo(
    () => ({
      alert: showAlert,
      actionMenu: showActionMenu,
    }),
    [showAlert, showActionMenu]
  );

  useEffect(() => {
    registerAppDialogHost(host);
    return () => registerAppDialogHost(null);
  }, [host]);

  const renderState = useMemo<AppDialogRenderState>(
    () => ({ alertState, menuState, closeAlert, closeMenu }),
    [alertState, menuState, closeAlert, closeMenu]
  );
  const shellActiveValue = useMemo(
    () => ({ active: shellHostActive, setActive: setShellHostActive }),
    [shellHostActive]
  );

  return (
    <AppDialogRenderContext.Provider value={renderState}>
      <AppDialogShellActiveContext.Provider value={shellActiveValue}>
        {children}
        {/* SPENDLY-604: alerts match a shell that pins its palette. Skipped
            once the Expense shell's own AppDialogShellHost is mounted, so
            the alert/menu isn't drawn twice and renders where the Tamagui
            scope is actually visible. */}
        {!shellHostActive ? (
          <ShellThemeScope>
            <Dialog
              isOpen={!!alertState}
              onClose={closeAlert}
              title={alertState?.title ?? ""}
              description={alertState?.message}
              actions={alertState?.actions}
              dismissible={alertState?.dismissible ?? true}
              actionsLayout={alertState?.actionsLayout}
            />
            <ActionMenuSheet
              isOpen={!!menuState}
              onClose={closeMenu}
              title={menuState?.title ?? ""}
              actions={menuState?.actions ?? []}
            />
          </ShellThemeScope>
        ) : null}
      </AppDialogShellActiveContext.Provider>
    </AppDialogRenderContext.Provider>
  );
}

/**
 * Mounted once inside the Expense shell (`app/(app)/_layout.tsx`, inside
 * `SpendlyDesignScope`), so `appDialog.alert`/`show`/`actionMenu` draw the
 * Tamagui-styled Dialog/ActionMenuSheet for every Expense screen. See the
 * comment on `AppDialogShellActiveContext` above.
 */
export function AppDialogShellHost() {
  const shellActive = useContext(AppDialogShellActiveContext);
  const renderState = useContext(AppDialogRenderContext);

  useEffect(() => {
    shellActive?.setActive(true);
    return () => shellActive?.setActive(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!renderState) return null;
  const { alertState, menuState, closeAlert, closeMenu } = renderState;

  return (
    <ShellThemeScope>
      <Dialog
        isOpen={!!alertState}
        onClose={closeAlert}
        title={alertState?.title ?? ""}
        description={alertState?.message}
        actions={alertState?.actions}
        dismissible={alertState?.dismissible ?? true}
        actionsLayout={alertState?.actionsLayout}
      />
      <ActionMenuSheet
        isOpen={!!menuState}
        onClose={closeMenu}
        title={menuState?.title ?? ""}
        actions={menuState?.actions ?? []}
      />
    </ShellThemeScope>
  );
}
