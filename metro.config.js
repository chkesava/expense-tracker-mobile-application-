const path = require("path");
const { getDefaultConfig } = require("expo/metro-config");
const { withNativeWind } = require("nativewind/metro");
const { withTamaguiResolver } = require("./scripts/metro/tamaguiResolver");

/** @type {import('expo/metro-config').MetroConfig} */
const config = getDefaultConfig(__dirname);

/**
 * Package exports resolution stays OFF globally.
 *
 * Originally this was required because the Firebase Auth RN entry depended on
 * the package.json "react-native" field, and enabling exports let Metro
 * resolve the web Auth build instead (see https://docs.expo.dev/guides/using-firebase/).
 * That reason no longer applies: since SPENDLY-638, native Auth is the
 * `@react-native-firebase/auth` native SDK (lib/firebase.native.ts), not the
 * Firebase JS SDK, so the Android/iOS bundle contains zero `@firebase/*`
 * modules regardless of this setting (verified in the Phase 1 Tamagui POC,
 * see docs/ui-modernization/TAMAGUI_COMPATIBILITY_REPORT.md §1, finding F-1).
 *
 * It stays off anyway: enabling it globally (Phase 1 "Approach A") re-resolves
 * ~19 unrelated existing dependencies (zod, @tanstack/query-core,
 * @noble/hashes, @gluestack-ui/utils, @radix-ui/*, tailwind-merge, …) to
 * different files for no benefit — see the same report §3A. Tamagui v3 needs
 * exports for its own subpaths only; see `withTamaguiResolver` below, which
 * narrows exports-on resolution to `tamagui`/`@tamagui/*` specifiers and
 * leaves every other module (Firebase included) on this legacy resolution.
 */
config.resolver.unstable_enablePackageExports = false;

/**
 * Per-product route exclusion.
 *
 * Expo Router discovers every route file under app/ regardless of whether
 * it's registered in a <Stack.Screen> — a <Stack.Screen> list only gates
 * navigation, not what Metro bundles. To keep a single-product build from
 * shipping the other two products' route code (and everything only they
 * import — components/ganesh, hooks/useGanesh*, etc. — which Metro then
 * drops as unreachable), block their route-group directories/files from
 * Metro's file crawler entirely. An unset EXPO_PUBLIC_PRODUCT applies no
 * blockList changes, so the existing combined build is unaffected.
 * See docs/MULTI_APP_SEPARATION_ANALYSIS.md §11/§22.
 */
const PRODUCTS = ["expense", "nutrition", "ganesh"];

// "landing" mirrors app.config.js's web-only pseudo-product: the bare-root
// chooser build. Only accepted when EXPO_WEB_BUILD=1 (set only by
// scripts/build-web.js), so it can never be selected for a native build.
const WEB_TARGETS = [...PRODUCTS, "landing"];
const isWebBuild = process.env.EXPO_WEB_BUILD === "1";

// Route-group directories/files (relative to app/) owned by each product.
const PRODUCT_ROUTES = {
  expense: ["(app)"],
  nutrition: ["(nutrition)"],
  ganesh: ["(ganesh)", "(ganesh-auth)", "ganesh-phone-auth.tsx"],
  landing: [],
};

// The landing build owns no product routes, but also has no use for the
// generic combined-build screens (workspace picker, onboarding, generic
// login) — those stay reachable only from a combined (unset-product) build.
const LANDING_EXTRA_BLOCKS = ["(auth)", "welcome.tsx", "onboarding.tsx"];

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Matches .../app/(nutrition)/... or .../app/ganesh-phone-auth.tsx on either path separator. */
function routeBlockPattern(routeName) {
  return new RegExp(`[\\\\/]app[\\\\/]${escapeRegExp(routeName)}([\\\\/]|$)`);
}

const activeProduct = (process.env.EXPO_PUBLIC_PRODUCT || "").trim();
const allowedProducts = isWebBuild ? WEB_TARGETS : PRODUCTS;

if (activeProduct && !allowedProducts.includes(activeProduct)) {
  throw new Error(
    `Unknown EXPO_PUBLIC_PRODUCT "${activeProduct}". Expected one of: ${allowedProducts.join(", ")}.`
  );
}

if (activeProduct) {
  const excludedRoutes = allowedProducts
    .filter((p) => p !== activeProduct)
    .flatMap((p) => PRODUCT_ROUTES[p]);
  if (activeProduct === "landing") {
    excludedRoutes.push(...LANDING_EXTRA_BLOCKS);
  }
  const existingBlockList = config.resolver.blockList;
  const existingList = Array.isArray(existingBlockList)
    ? existingBlockList
    : existingBlockList
      ? [existingBlockList]
      : [];

  config.resolver.blockList = [...existingList, ...excludedRoutes.map(routeBlockPattern)];
}

/**
 * Product-specific JS splash overlay. A static import of both overlays would
 * pull the Expense `spendly-splash.png` into a Ganesh bundle. Metro resolves the
 * `product-splash-overlay` package name to one file per EXPO_PUBLIC_PRODUCT.
 */
const splashOverlayFile =
  activeProduct === "ganesh"
    ? path.resolve(__dirname, "components/ganesh/splash/GaneshSplashOverlay.tsx")
    : activeProduct === null
      ? path.resolve(__dirname, "components/splash/WorkspaceSplashOverlay.tsx")
      : path.resolve(__dirname, "components/splash/DefaultSplashOverlay.tsx");

/**
 * SPENDLY-777. The Expense-only Tamagui-styled toast item, resolved for
 * every product the SAME way product-splash-overlay is: lib/toast.tsx
 * (shared by all three products, 164 callers) must import this by its
 * virtual name only, never the real file path directly — Metro bundles
 * based on static imports regardless of the runtime
 * `SpendlyDesignScope === 'tamagui'` check inside lib/toast.tsx, so an
 * unconditional direct import would still pull tamagui and the
 * Iconoir-backed icon registry into Ganesh/Nutrition's bundles even though
 * neither ever renders it. Verified via a real `expo export` + bundle grep
 * before and after this fix — see docs/SPENDLY-777-tamagui-core-toast.md.
 */
// Explicitly exclude only Ganesh/Nutrition (the products that must never
// reach Tamagui), rather than allowlisting "expense" alone: an unset
// EXPO_PUBLIC_PRODUCT is the combined build (today's production build, per
// docs/MULTI_APP_SEPARATION_ANALYSIS.md), which still needs the real
// component for its Expense routes.
const toastTamaguiItemFile =
  activeProduct === "ganesh" || activeProduct === "nutrition"
    ? path.resolve(__dirname, "components/ui/ToastItemStub.tsx")
    : path.resolve(__dirname, "components/ui/ToastItemTamagui.tsx");

/**
 * SPENDLY-777 (follow-up). Same leak, same fix, for the three core
 * components whose Tamagui-backed internals were ALSO unconditionally
 * imported by their shared wrapper (Button.tsx, Input.tsx, Card.tsx) — a
 * real `expo export` + bundle grep caught ~100 "tamagui" references still
 * present in Ganesh/Nutrition web bundles AFTER the toast fix landed,
 * traced to these three, not to lib/toast.tsx. See
 * docs/SPENDLY-777-tamagui-core-toast.md.
 */
const isGaneshOrNutrition = activeProduct === "ganesh" || activeProduct === "nutrition";
const buttonTamaguiItemFile = isGaneshOrNutrition
  ? path.resolve(__dirname, "components/ui/ButtonTamaguiStub.tsx")
  : path.resolve(__dirname, "components/ui/ButtonTamagui.tsx");
const inputTamaguiItemFile = isGaneshOrNutrition
  ? path.resolve(__dirname, "components/ui/InputTamaguiStub.tsx")
  : path.resolve(__dirname, "components/ui/InputTamagui.tsx");
const cardTamaguiItemFile = isGaneshOrNutrition
  ? path.resolve(__dirname, "components/ui/CardTamaguiStub.tsx")
  : path.resolve(__dirname, "components/ui/CardTamagui.tsx");

/**
 * SPENDLY-778. Same pattern, applied from the start this time (the
 * SPENDLY-777 lesson): components/common/Dialog.tsx is shared by Expense
 * and one Ganesh consumer (app/(ganesh)/seva/[id].tsx), so its Tamagui
 * internals must never be a direct, unconditional import either.
 */
const dialogTamaguiItemFile = isGaneshOrNutrition
  ? path.resolve(__dirname, "components/ui/DialogTamaguiStub.tsx")
  : path.resolve(__dirname, "components/ui/DialogTamagui.tsx");

/**
 * SPENDLY-778. The highest-risk item in the epic: components/common/
 * Modal.tsx is shared by all three products (77 consumers). Same pattern.
 */
const modalTamaguiItemFile = isGaneshOrNutrition
  ? path.resolve(__dirname, "components/ui/ModalTamaguiStub.tsx")
  : path.resolve(__dirname, "components/ui/ModalTamagui.tsx");

config.resolver.extraNodeModules = {
  ...(config.resolver.extraNodeModules || {}),
  "product-splash-overlay": splashOverlayFile,
  "toast-tamagui-item": toastTamaguiItemFile,
  "button-tamagui-item": buttonTamaguiItemFile,
  "input-tamagui-item": inputTamaguiItemFile,
  "card-tamagui-item": cardTamaguiItemFile,
  "dialog-tamagui-item": dialogTamaguiItemFile,
  "modal-tamagui-item": modalTamaguiItemFile,
};

/**
 * SPENDLY-96. `expo-quick-actions` is an exports-only package: no `main`,
 * no `module`, no `react-native` field and no root `index.js`. Package
 * exports are disabled above (Firebase Auth needs the legacy `react-native`
 * field), so Metro has no entry point to resolve and emits a module that
 * throws `Error: Cannot find module` the moment anything requires it.
 *
 * That shipped in v2.0.8/build 93 as a startup crash: the throw escaped
 * `useAppShortcutHandler`'s listener effect and hit AppErrorBoundary.
 * The handler is fail-safe now, but without this alias Quick Actions would
 * merely be silently dead — Android registered no shortcuts at all.
 *
 * Point at the `react-native` condition's entry directly. Re-enabling
 * package exports globally is not an option here; see the comment above
 * `unstable_enablePackageExports = false`.
 */
const quickActionsEntry = path.resolve(
  __dirname,
  "node_modules/expo-quick-actions/build/index.js"
);

const previousResolveRequest = config.resolver.resolveRequest;
const resolveWithLegacyFallback = withTamaguiResolver(previousResolveRequest);
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (moduleName === "product-splash-overlay") {
    return { type: "sourceFile", filePath: splashOverlayFile };
  }
  if (moduleName === "toast-tamagui-item") {
    return { type: "sourceFile", filePath: toastTamaguiItemFile };
  }
  if (moduleName === "button-tamagui-item") {
    return { type: "sourceFile", filePath: buttonTamaguiItemFile };
  }
  if (moduleName === "input-tamagui-item") {
    return { type: "sourceFile", filePath: inputTamaguiItemFile };
  }
  if (moduleName === "card-tamagui-item") {
    return { type: "sourceFile", filePath: cardTamaguiItemFile };
  }
  if (moduleName === "dialog-tamagui-item") {
    return { type: "sourceFile", filePath: dialogTamaguiItemFile };
  }
  if (moduleName === "modal-tamagui-item") {
    return { type: "sourceFile", filePath: modalTamaguiItemFile };
  }
  // Web has its own implementation and resolves through the same gap.
  if (moduleName === "expo-quick-actions" && platform !== "web") {
    return { type: "sourceFile", filePath: quickActionsEntry };
  }
  return resolveWithLegacyFallback(context, moduleName, platform);
};

// SPENDLY-774: the Tamagui dev sandbox is Expense-only. Without this, Expo
// Router would bundle it (and Tamagui) into Ganesh/Nutrition builds too.
if (activeProduct && activeProduct !== "expense") {
  const currentBlockList = config.resolver.blockList;
  const currentList = Array.isArray(currentBlockList)
    ? currentBlockList
    : currentBlockList
      ? [currentBlockList]
      : [];
  config.resolver.blockList = [...currentList, /[\\/]app[\\/]\(dev\)[\\/]tamagui-sandbox\.tsx$/];
}

if (activeProduct === "ganesh") {
  const currentBlockList = config.resolver.blockList;
  const currentList = Array.isArray(currentBlockList)
    ? currentBlockList
    : currentBlockList
      ? [currentBlockList]
      : [];
  config.resolver.blockList = [
    ...currentList,
    /[\\/]assets[\\/]branding[\\/]spendly-splash\.png$/,
  ];
}

module.exports = withNativeWind(config, { input: './globals.css' });
