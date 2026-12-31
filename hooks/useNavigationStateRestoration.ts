import { useEffect, useRef } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Linking from "expo-linking";
import { useGlobalSearchParams, usePathname, useRouter } from "expo-router";

import { hasPendingAppShortcut } from "@/lib/pendingAppShortcut";
import { hasPendingShareImport } from "@/lib/pendingShareImport";
import {
  isPersistableRoute,
  isRestorableRoute,
  lastRouteStorageKey,
  normalizeStoredRoute,
  routeWithViewParams,
  shouldRestoreRoute,
} from "@/shared/config/routeRestoration";

/**
 * Remembers the last screen per user and resumes it on a plain cold start.
 *
 * Two rules keep this from fighting the rest of navigation: the key is scoped
 * to the signed-in uid (a saved route must never survive into another account),
 * and restoration is skipped whenever a deep link, notification, or
 * home-screen Quick Action already decided where the app should open.
 */
export function useNavigationStateRestoration(uid: string | undefined) {
  const pathname = usePathname();
  // `usePathname()` has no query: without these, a drill-down reopened its
  // default month and tab after a cold start (PR #239 review).
  const params = useGlobalSearchParams();
  const router = useRouter();
  const restoredForUid = useRef<string | null>(null);
  // Read inside the async restore without making it a dependency.
  const pathnameRef = useRef(pathname);
  pathnameRef.current = pathname;

  // 1. Remember the active route, with its view params (month, tab, …).
  const route = pathname ? routeWithViewParams(normalizeStoredRoute(pathname), params) : "";
  useEffect(() => {
    if (!uid || !route) return;
    if (!isPersistableRoute(route)) return;
    AsyncStorage.setItem(lastRouteStorageKey(uid), route).catch(() => undefined);
  }, [route, uid]);

  // 2. Resume it once per signed-in user, only on an unremarkable launch.
  useEffect(() => {
    if (!uid || restoredForUid.current === uid) return;
    restoredForUid.current = uid;

    let cancelled = false;

    void (async () => {
      const [savedRoute, initialUrl] = await Promise.all([
        AsyncStorage.getItem(lastRouteStorageKey(uid)).catch(() => null),
        // A deep link (or a notification carrying one) is a more specific
        // intent than "wherever you were last time".
        Linking.getInitialURL().catch(() => null),
      ]);
      if (cancelled) return;

      const openedFromLink = Boolean(initialUrl && !isBareLaunchUrl(initialUrl));

      if (
        shouldRestoreRoute({
          savedRoute,
          currentRoute: normalizeStoredRoute(pathnameRef.current),
          openedFromLink,
          // SPENDLY-805: a shared receipt is heading to its review screen.
          openedFromShortcut: hasPendingAppShortcut() || hasPendingShareImport(),
        })
      ) {
        router.replace(savedRoute as never);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [uid, router]);
}

/**
 * Launching from the home screen still reports a URL on Android
 * (`scheme:///` or the bare host); only a path means a real destination.
 */
function isBareLaunchUrl(url: string): boolean {
  const parsed = Linking.parse(url);
  const path = parsed.path?.replace(/^\/+|\/+$/g, "") ?? "";
  return path.length === 0;
}

/** Clears the remembered route for a user — called on sign-out. */
export async function clearSavedRoute(uid: string): Promise<void> {
  await AsyncStorage.removeItem(lastRouteStorageKey(uid)).catch(() => undefined);
}

export { isRestorableRoute };
