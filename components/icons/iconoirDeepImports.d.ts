// SPENDLY-776: iconoir-react-native@7.12.2 ships per-icon runtime files under
// dist/regular/*.js and dist/solid/*.js (verified: 1,383 regular + 288 solid
// .js files), but NO per-icon .d.ts — only the root dist/index.d.ts types the
// whole barrel together. Deep-importing a single icon (required so Metro
// bundles only the icons Expense actually uses, not the full 1,671-icon
// barrel — see registry.ts) is therefore untyped by default
// (`Cannot find module … or its corresponding type declarations`, TS2307).
//
// This ambient wildcard declaration types every such deep import as the same
// shape the root barrel's .d.ts already declares each icon to be
// (`ComponentType<SvgProps & RefAttributes<Svg>>`), without needing a
// per-icon shim. Scoped to this folder only: registry.ts is the one file
// that performs these deep imports.
declare module "iconoir-react-native/dist/regular/*.js" {
  import type { RefAttributes, ComponentType } from "react";
  import type { Svg, SvgProps } from "react-native-svg";
  const Icon: ComponentType<SvgProps & RefAttributes<Svg>>;
  export default Icon;
}

declare module "iconoir-react-native/dist/solid/*.js" {
  import type { RefAttributes, ComponentType } from "react";
  import type { Svg, SvgProps } from "react-native-svg";
  const Icon: ComponentType<SvgProps & RefAttributes<Svg>>;
  export default Icon;
}
