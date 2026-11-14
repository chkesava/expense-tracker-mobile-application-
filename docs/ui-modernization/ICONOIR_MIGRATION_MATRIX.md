# Iconoir Migration Matrix (Phase 2, Stage A)

| | |
|---|---|
| Date | 2026-11-15 |
| Scope | Docs only. SPENDLY-775. Every Lucide icon used anywhere in the repo, mapped to its Iconoir 7.12.2 equivalent, carried over **byte-for-byte** from the verified Phase 0 table ([COMPONENT_MIGRATION_MATRIX.md §B](COMPONENT_MIGRATION_MATRIX.md#b-lucide--iconoir-icon-mapping-all-219-icons)) and re-validated here. |
| Re-verification | Every proposed Iconoir name was checked again against `iconoir-react-native@7.12.2`'s published export list (1,671 names: 1,383 regular + 288 `…Solid`) — **0 invented names**, same result as Phase 0. |
| Migration scope | **Expense only.** Rows used only by Ganesh (**G**) or Nutrition (**N**) are listed for completeness and planning context but are **not migrated** by this epic — Ganesh and Nutrition stay on `lucide-react-native` permanently, per the epic's constraints. Rows marked **E** or **S** (shared, reached through the Expense-only `IconSet` context) are the ones Stages G1–G8 actually touch. |
| Companion | [TAMAGUI_FULL_COMPONENT_CATALOG.md](TAMAGUI_FULL_COMPONENT_CATALOG.md), [TAMAGUI_COMPONENT_MIGRATION_PLAN.md](TAMAGUI_COMPONENT_MIGRATION_PLAN.md) |

**Column key**
- **Usages (files)** — number of files importing that Lucide icon (from the Phase 0 repo-wide scan, re-verified counts unchanged since no icon imports have changed between Phase 0 and now).
- **Products** — E=Expense, N=Nutrition, G=Ganesh, S=Shared component (reached by all three via the barrel/common components), A=`app/(auth)/login.tsx` (the pre-product-selection auth screen, which stays on Lucide — see note below).
- **Match quality** — Exact (same metaphor and glyph) / Close (same metaphor, minor glyph difference) / Approx (different metaphor, acceptable) / Gap (no equivalent).
- **Custom icon required?** — mechanically derived: **Yes** exactly where Match quality is **Gap** (20 rows), **No** otherwise. No icon is marked "custom required" on any other basis.

**Important, carried over from Phase 0:** no Lucide icon *name* is persisted in Firestore or Supabase. Category icons are emoji (`shared/data/categoryTaxonomy.ts`), and goal `iconKey` values (`shared/types/goal.ts`, `GOAL_ICON_KEYS`) are app-owned kebab-case keys resolved in `components/goals/GoalIcon.tsx` — **no data migration is needed anywhere in this matrix.** Only the in-code icon-name-to-component mappings change.

**`app/(auth)/login.tsx` stays on Lucide.** It renders before a product is selected (combined/unset-`EXPO_PUBLIC_PRODUCT` builds can reach it from any of the three products), so it cannot safely assume the Expense `IconSet` context is active. It is intentionally excluded from Stage G7.

---

## Full mapping (219 icons)

| # | Lucide icon | Usages (files) | Products | Iconoir equivalent | Match quality | Custom icon required? | Notes |
|---|---|---|---|---|---|---|---|
| 1 | `ChevronRight` | 95 | E N G S | `NavArrowRight` | Exact | No |  |
| 2 | `X` | 52 | E N G S | `Xmark` | Exact | No |  |
| 3 | `Plus` | 50 | E N G S | `Plus` | Exact | No |  |
| 4 | `Wallet` | 42 | E G S | `Wallet` | Exact | No |  |
| 5 | `TrendingUp` | 39 | E S | `GraphUp` | Close | No | Iconoir has no plain zig-zag arrow; GraphUp is the trend line with arrow |
| 6 | `Sparkles` | 31 | E N G S | `Sparks` | Exact | No |  |
| 7 | `Trash2` | 31 | E N G | `Trash` | Close | No | Lid style differs slightly; Bin is the alternative |
| 8 | `ArrowUpRight` | 29 | E G | `ArrowUpRight` | Exact | No |  |
| 9 | `Check` | 28 | E G | `Check` | Exact | No |  |
| 10 | `CreditCard` | 27 | E S | `CreditCard` | Exact | No |  |
| 11 | `Landmark` | 27 | E G S | `Bank` | Exact | No | Same columned-building metaphor |
| 12 | `Users` | 26 | E G S | `Group` | Exact | No |  |
| 13 | `AlertTriangle` | 25 | E G S | `WarningTriangle` | Exact | No | Merge with TriangleAlert |
| 14 | `Calendar` | 24 | E G | `Calendar` | Exact | No |  |
| 15 | `Receipt` | 22 | E G S | `Page` | Gap | **Yes** | No receipt glyph in Iconoir; Page is a weak stand-in. Keep a custom SVG receipt in components/icons/custom |
| 16 | `Pencil` | 21 | E | `EditPencil` | Exact | No | Merge with Edit3 and SquarePen |
| 17 | `ArrowDownLeft` | 20 | E G | `ArrowDownLeft` | Exact | No |  |
| 18 | `CheckCircle2` | 18 | E S | `CheckCircle` | Exact | No | Merge with CheckCircle |
| 19 | `Scale` | 16 | E N | `Weight` | Approx | No | Nutrition uses it as a body-weight scale (Weight is a good fit); Expense decisions use it as balance-of-options, which has no Iconoir match. Use custom SVG for the balance meaning |
| 20 | `BarChart3` | 15 | E S | `StatsReport` | Approx | No | Iconoir has no plain bar-chart glyph; StatsReport or ReportColumns. Merge with other chart icons |
| 21 | `CalendarDays` | 15 | E G S | `Calendar` | Close | No | No day-grid variant; plain Calendar |
| 22 | `ChevronDown` | 15 | E G S | `NavArrowDown` | Exact | No |  |
| 23 | `ChevronLeft` | 15 | E N S | `NavArrowLeft` | Exact | No |  |
| 24 | `Info` | 15 | E G S | `InfoCircle` | Exact | No |  |
| 25 | `Target` | 15 | E S | — (none) | Gap | **Yes** | No target/bullseye. Custom SVG (goals feature identity). Note Iconoir has no Crosshair either in the searched list |
| 26 | `ArrowLeft` | 14 | E N G | `ArrowLeft` | Exact | No |  |
| 27 | `TrendingDown` | 14 | E | `GraphDown` | Close | No | Pairs with GraphUp |
| 28 | `FileText` | 13 | E | `Page` | Close | No |  |
| 29 | `Lightbulb` | 13 | E S | `LightBulb` | Exact | No | Casing differs: LightBulb |
| 30 | `PiggyBank` | 13 | E | `PiggyBank` | Exact | No |  |
| 31 | `Flame` | 12 | E N G | `FireFlame` | Exact | No | Ganesh uses Flame for diya/aarti identity; review in Ganesh visual QA |
| 32 | `Lock` | 12 | E G S A | `Lock` | Exact | No |  |
| 33 | `Repeat` | 12 | E G S | `Repeat` | Exact | No |  |
| 34 | `RotateCcw` | 12 | E | `Undo` | Close | No | Undo arc; also RefreshDouble |
| 35 | `SlidersHorizontal` | 12 | E G | `ControlSlider` | Close | No | Verify glyph orientation; Filter is the fallback |
| 36 | `Gift` | 11 | E G | `Gift` | Exact | No |  |
| 37 | `HandCoins` | 11 | E G S | `HandCash` | Close | No | Hand with cash instead of coins |
| 38 | `RefreshCw` | 11 | E G S | `Refresh` | Exact | No |  |
| 39 | `AlertCircle` | 10 | E S | `WarningCircle` | Exact | No |  |
| 40 | `ArrowDownRight` | 10 | E | `ArrowDownRight` | Exact | No |  |
| 41 | `ArrowRight` | 10 | E | `ArrowRight` | Exact | No |  |
| 42 | `Bell` | 10 | E G | `Bell` | Exact | No |  |
| 43 | `Package` | 10 | E G | `Package` | Exact | No |  |
| 44 | `ArrowLeftRight` | 9 | E N | `DataTransferBoth` | Approx | No | Transfer arrows read as data transfer; alternative ArrowSeparate. Consider custom SVG for money transfer |
| 45 | `Banknote` | 9 | E | `Cash` | Exact | No |  |
| 46 | `CalendarClock` | 9 | E | `Calendar` | Approx | No | No calendar+clock combo; Calendar or CalendarRotate for recurring |
| 47 | `FlaskConical` | 9 | E | `Flask` | Exact | No | What-If feature identity |
| 48 | `Shield` | 9 | E G | `Shield` | Exact | No |  |
| 49 | `WifiOff` | 9 | E G S | `WifiOff` | Exact | No |  |
| 50 | `Building2` | 8 | E G | `Building` | Exact | No |  |
| 51 | `Clock` | 8 | E G | `Clock` | Exact | No |  |
| 52 | `Eye` | 8 | E A | `Eye` | Exact | No |  |
| 53 | `History` | 8 | E G | `ClockRotateRight` | Exact | No |  |
| 54 | `Home` | 8 | E G | `Home` | Exact | No | Merge with HomeIcon/House |
| 55 | `Activity` | 7 | E N | `Activity` | Exact | No |  |
| 56 | `Download` | 7 | E | `Download` | Exact | No |  |
| 57 | `Search` | 7 | E G S | `Search` | Exact | No |  |
| 58 | `Trophy` | 7 | E G S | `Trophy` | Exact | No |  |
| 59 | `User` | 7 | E N G | `User` | Exact | No |  |
| 60 | `EyeOff` | 6 | E A | `EyeClosed` | Close | No | Closed-eye metaphor instead of slashed eye |
| 61 | `Hourglass` | 6 | E | `Hourglass` | Exact | No |  |
| 62 | `IndianRupee` | 6 | E G | — (none) | Gap | **Yes** | No rupee glyph in Iconoir (it has Dollar/Euro/Pound/Yen only). Custom SVG required; this is a product-identity icon for an INR app |
| 63 | `Minus` | 6 | E | `Minus` | Exact | No |  |
| 64 | `MoreHorizontal` | 6 | E | `MoreHoriz` | Exact | No |  |
| 65 | `PieChart` | 6 | E N | — (none) | Gap | **Yes** | No pie/donut glyph. Custom SVG, or use StatsReport |
| 66 | `ReceiptText` | 6 | E | `Page` | Gap | **Yes** | See Receipt; custom SVG |
| 67 | `ShieldCheck` | 6 | E G S | `ShieldCheck` | Exact | No |  |
| 68 | `UtensilsCrossed` | 6 | G | `Cutlery` | Exact | No | Ganesh prasadam identity |
| 69 | `ArrowDown` | 5 | E | `ArrowDown` | Exact | No |  |
| 70 | `ArrowUp` | 5 | E | `ArrowUp` | Exact | No |  |
| 71 | `FileSpreadsheet` | 5 | E | `Page` | Approx | No | No spreadsheet glyph; ReportColumns is an alternative |
| 72 | `LineChart` | 5 | E | `GraphUp` | Approx | No | Merge with ChartLine |
| 73 | `MapPin` | 5 | E G | `MapPin` | Exact | No |  |
| 74 | `Plane` | 5 | E S | `Airplane` | Exact | No |  |
| 75 | `Share2` | 5 | E | `ShareAndroid` | Exact | No | Platform choice: ShareIos on iOS |
| 76 | `Smartphone` | 5 | E G | `SmartphoneDevice` | Exact | No |  |
| 77 | `Tag` | 5 | E | `Label` | Close | No |  |
| 78 | `Archive` | 4 | E | `Archive` | Exact | No |  |
| 79 | `ArrowUpDown` | 4 | E | `Sort` | Close | No |  |
| 80 | `BellRing` | 4 | E | `BellNotification` | Close | No |  |
| 81 | `ChevronUp` | 4 | E | `NavArrowUp` | Exact | No |  |
| 82 | `CloudOff` | 4 | E | `CloudDesync` | Close | No |  |
| 83 | `HelpCircle` | 4 | E | `HelpCircle` | Exact | No |  |
| 84 | `IdCard` | 4 | E | — (none) | Gap | **Yes** | No ID-card glyph found (searched Id, Passport). Custom SVG or UserSquare |
| 85 | `Layers` | 4 | E | — (none) | Gap | **Yes** | No layers/stack glyph (searched Layer, Stack). Custom SVG or ViewGrid |
| 86 | `LayoutGrid` | 4 | E | `ViewGrid` | Exact | No |  |
| 87 | `ListChecks` | 4 | E | `TaskList` | Exact | No |  |
| 88 | `Play` | 4 | E G | `Play` | Exact | No |  |
| 89 | `Store` | 4 | E | `Shop` | Exact | No |  |
| 90 | `Ticket` | 4 | G | — (none) | Gap | **Yes** | No ticket/coupon glyph. Ganesh Token Laddu identity; custom SVG |
| 91 | `TriangleAlert` | 4 | E G | `WarningTriangle` | Exact | No | Merge with AlertTriangle |
| 92 | `UserPlus` | 4 | G | `UserPlus` | Exact | No |  |
| 93 | `Briefcase` | 3 | E | `Suitcase` | Close | No |  |
| 94 | `Calculator` | 3 | E | `Calculator` | Exact | No |  |
| 95 | `CalendarRange` | 3 | E | `Calendar` | Approx | No |  |
| 96 | `ChartCandlestick` | 3 | E | `CandlestickChart` | Exact | No |  |
| 97 | `ExternalLink` | 3 | E | `OpenNewWindow` | Exact | No |  |
| 98 | `Filter` | 3 | E | `Filter` | Exact | No |  |
| 99 | `Flower2` | 3 | E S | `Flower` | Exact | No |  |
| 100 | `FolderLock` | 3 | E S | `Folder` | Approx | No | No locked-folder; Folder or BookLock |
| 101 | `Link2` | 3 | E | `Link` | Exact | No |  |
| 102 | `LogOut` | 3 | E N G | `LogOut` | Exact | No |  |
| 103 | `Mail` | 3 | G A | `Mail` | Exact | No |  |
| 104 | `MoreVertical` | 3 | E S | `MoreVert` | Exact | No |  |
| 105 | `Palette` | 3 | E | `Palette` | Exact | No |  |
| 106 | `Paperclip` | 3 | E | `Attachment` | Exact | No |  |
| 107 | `Percent` | 3 | E | `Percentage` | Exact | No |  |
| 108 | `Phone` | 3 | G | `Phone` | Exact | No |  |
| 109 | `Pin` | 3 | E | `Pin` | Exact | No |  |
| 110 | `ReceiptIndianRupee` | 3 | E | — (none) | Gap | **Yes** | Custom SVG (receipt + rupee) |
| 111 | `Settings` | 3 | E | `Settings` | Exact | No | Merge with Settings2 |
| 112 | `ShoppingBag` | 3 | E | `ShoppingBag` | Exact | No |  |
| 113 | `Sprout` | 3 | E G S | `Leaf` | Approx | No | No sprout/seedling; Leaf |
| 114 | `XCircle` | 3 | E S | `XmarkCircle` | Exact | No |  |
| 115 | `Apple` | 2 | E | `Apple` | Exact | No |  |
| 116 | `ArrowDownToLine` | 2 | E | `Download` | Close | No |  |
| 117 | `ArrowRightLeft` | 2 | E | `DataTransferBoth` | Approx | No | See ArrowLeftRight |
| 118 | `BadgeCheck` | 2 | E | `BadgeCheck` | Exact | No |  |
| 119 | `Ban` | 2 | E | `Prohibition` | Exact | No |  |
| 120 | `Bot` | 2 | E | `Cpu` | Approx | No | No robot glyph; Brain or Cpu for AI assistant |
| 121 | `Building` | 2 | E | `Building` | Exact | No |  |
| 122 | `Camera` | 2 | E | `Camera` | Exact | No |  |
| 123 | `Car` | 2 | E | `Car` | Exact | No |  |
| 124 | `CheckCircle` | 2 | E S | `CheckCircle` | Exact | No |  |
| 125 | `Coins` | 2 | E S | `Coins` | Exact | No |  |
| 126 | `Compass` | 2 | E | `Compass` | Exact | No |  |
| 127 | `FolderPlus` | 2 | E | `FolderPlus` | Exact | No |  |
| 128 | `FolderTree` | 2 | E | `Folder` | Approx | No |  |
| 129 | `GraduationCap` | 2 | E | `GraduationCap` | Exact | No |  |
| 130 | `House` | 2 | E | `Home` | Exact | No |  |
| 131 | `Image` | 2 | E | `MediaImage` | Exact | No | Merge with ImageIcon |
| 132 | `ImageIcon` | 2 | E | `MediaImage` | Exact | No |  |
| 133 | `Inbox` | 2 | G | — (none) | Gap | **Yes** | No inbox/tray glyph found; MailIn is the closest |
| 134 | `ListFilter` | 2 | E | `FilterList` | Exact | No |  |
| 135 | `ListOrdered` | 2 | E | `NumberedListLeft` | Exact | No |  |
| 136 | `Pause` | 2 | E | `Pause` | Exact | No |  |
| 137 | `PlusCircle` | 2 | E | `PlusCircle` | Exact | No |  |
| 138 | `ScanBarcode` | 2 | N | `ScanBarcode` | Exact | No |  |
| 139 | `ScanLine` | 2 | E N | `Scanning` | Close | No |  |
| 140 | `ShieldAlert` | 2 | E | `ShieldAlert` | Exact | No |  |
| 141 | `Star` | 2 | E | `Star` | Exact | No | Uses fill when favourite: use StarSolid |
| 142 | `Sunrise` | 2 | E G | `SunLight` | Approx | No | No sunrise/sunset; Ganesh prasadam morning/evening sessions. Custom SVG recommended |
| 143 | `Sunset` | 2 | E G | `HalfMoon` | Approx | No | See Sunrise |
| 144 | `UserRound` | 2 | E | `UserCircle` | Close | No |  |
| 145 | `Wand2` | 2 | E | `MagicWand` | Exact | No |  |
| 146 | `ArchiveRestore` | 1 | E | `DatabaseRestore` | Approx | No |  |
| 147 | `ArrowDownWideNarrow` | 1 | E | `SortDown` | Exact | No |  |
| 148 | `ArrowUpFromLine` | 1 | E | `ArrowsUpFromLine` | Exact | No |  |
| 149 | `ArrowUpNarrowWide` | 1 | E | `SortUp` | Exact | No |  |
| 150 | `Award` | 1 | E | `Medal` | Close | No |  |
| 151 | `Baby` | 1 | E | — (none) | Gap | **Yes** | Category glyph; no baby icon. Fallback Emoji or custom |
| 152 | `BadgePercent` | 1 | E | `PercentageCircle` | Close | No |  |
| 153 | `Bookmark` | 1 | E | `Bookmark` | Exact | No |  |
| 154 | `BookmarkPlus` | 1 | E | `BookmarkBook` | Approx | No | No bookmark-plus; Bookmark + Plus composition or Bookmark |
| 155 | `Brush` | 1 | G | `DesignPencil` | Approx | No | No brush; ColorFilter/DesignPencil |
| 156 | `CalendarPlus` | 1 | G | `CalendarPlus` | Exact | No |  |
| 157 | `CalendarSync` | 1 | E | `CalendarRotate` | Close | No |  |
| 158 | `ChartLine` | 1 | E | `GraphUp` | Approx | No |  |
| 159 | `Circle` | 1 | E | `Circle` | Exact | No |  |
| 160 | `CircleDot` | 1 | E | — (none) | Gap | **Yes** | Not confirmed; verify (radio-style). Custom or Circle |
| 161 | `CircleSlash` | 1 | E | `Prohibition` | Close | No |  |
| 162 | `CircleStop` | 1 | G | — (none) | Gap | **Yes** | No stop glyph found (only BusStop). Use XmarkCircle or custom |
| 163 | `Clapperboard` | 1 | E | `Movie` | Close | No |  |
| 164 | `ClipboardCheck` | 1 | G | `ClipboardCheck` | Exact | No |  |
| 165 | `ClipboardList` | 1 | G | `PasteClipboard` | Approx | No |  |
| 166 | `Clock3` | 1 | E | `Clock` | Exact | No |  |
| 167 | `Copy` | 1 | E | `Copy` | Exact | No |  |
| 168 | `CornerDownLeft` | 1 | E | — (none) | Gap | **Yes** | Return/enter arrow not found; Reply is closest |
| 169 | `Delete` | 1 | E | — (none) | Gap | **Yes** | Backspace key glyph not found; Erase is closest |
| 170 | `DollarSign` | 1 | E | `Dollar` | Exact | No |  |
| 171 | `Droplet` | 1 | N | `Droplet` | Exact | No |  |
| 172 | `Droplets` | 1 | N | `Droplet` | Close | No |  |
| 173 | `Edit3` | 1 | E | `EditPencil` | Exact | No |  |
| 174 | `FileBarChart` | 1 | G | `StatsReport` | Close | No |  |
| 175 | `FileDown` | 1 | G | `PageDown` | Close | No |  |
| 176 | `FilePlus2` | 1 | E | `PagePlus` | Exact | No |  |
| 177 | `FileQuestion` | 1 | E | — (none) | Gap | **Yes** | No page+question; Page or ShieldQuestion |
| 178 | `FileUp` | 1 | E | `PageUp` | Close | No |  |
| 179 | `Fingerprint` | 1 | E | `Fingerprint` | Exact | No |  |
| 180 | `Flag` | 1 | E | `TriangleFlag` | Close | No |  |
| 181 | `FolderOpen` | 1 | E | `Folder` | Approx | No |  |
| 182 | `Gauge` | 1 | E | `DashboardSpeed` | Exact | No |  |
| 183 | `GitMerge` | 1 | E | `GitMerge` | Exact | No |  |
| 184 | `Globe` | 1 | E | `Globe` | Exact | No |  |
| 185 | `HandHeart` | 1 | G | `Donate` | Exact | No | Ganesh contribution identity |
| 186 | `HandPlatter` | 1 | G | — (none) | Gap | **Yes** | Prasadam serving; custom SVG or Cutlery |
| 187 | `Hash` | 1 | E | `Hashtag` | Exact | No |  |
| 188 | `Heart` | 1 | E | `Heart` | Exact | No |  |
| 189 | `HeartPulse` | 1 | E | `Healthcare` | Close | No |  |
| 190 | `Laptop` | 1 | E | `Laptop` | Exact | No |  |
| 191 | `Leaf` | 1 | N | `Leaf` | Exact | No |  |
| 192 | `Menu` | 1 | E | `Menu` | Exact | No |  |
| 193 | `MinusCircle` | 1 | E | `MinusCircle` | Exact | No |  |
| 194 | `Moon` | 1 | E | `HalfMoon` | Exact | No |  |
| 195 | `Music` | 1 | G | `MusicDoubleNote` | Exact | No |  |
| 196 | `NotebookPen` | 1 | E | `Journal` | Close | No |  |
| 197 | `PartyPopper` | 1 | E | — (none) | Gap | **Yes** | No party glyph; Sparks or custom |
| 198 | `PawPrint` | 1 | E | — (none) | Gap | **Yes** | Category glyph; no paw. Fallback Emoji or custom |
| 199 | `PinOff` | 1 | E | `PinSlash` | Exact | No |  |
| 200 | `Printer` | 1 | E | `Printer` | Exact | No |  |
| 201 | `Rocket` | 1 | E | `Rocket` | Exact | No |  |
| 202 | `Scissors` | 1 | E | `Scissor` | Exact | No |  |
| 203 | `Send` | 1 | E | `Send` | Exact | No |  |
| 204 | `Settings2` | 1 | G | `Settings` | Close | No |  |
| 205 | `ShoppingCart` | 1 | E | `Cart` | Exact | No |  |
| 206 | `Sigma` | 1 | E | `SigmaFunction` | Exact | No |  |
| 207 | `SquarePen` | 1 | E | `EditPencil` | Close | No |  |
| 208 | `Sun` | 1 | E | `SunLight` | Exact | No |  |
| 209 | `Undo2` | 1 | E | `Undo` | Exact | No |  |
| 210 | `Unlink` | 1 | E | `LinkSlash` | Exact | No |  |
| 211 | `Upload` | 1 | E | `Upload` | Exact | No |  |
| 212 | `UploadCloud` | 1 | E | `CloudUpload` | Exact | No |  |
| 213 | `UserMinus` | 1 | E | — (none) | Gap | **Yes** | No UserMinus (UserXmark exists) |
| 214 | `Utensils` | 1 | E | `Cutlery` | Exact | No |  |
| 215 | `Waves` | 1 | G | `SeaWaves` | Exact | No |  |
| 216 | `Wrench` | 1 | E | `Wrench` | Exact | No |  |
| 217 | `Zap` | 1 | E | `Flash` | Exact | No |  |
| 218 | `ZoomIn` | 1 | E | `ZoomIn` | Exact | No |  |
| 219 | `ZoomOut` | 1 | E | `ZoomOut` | Exact | No |  |

---

## Summary

| Match quality | Icons | Total file-usages |
|---|---|---|
| Exact | 148 | 1,054 |
| Close | 31 | 193 |
| Approx | 20 | 84 |
| **Gap (custom icon required)** | **20** | **82** |
| **Total** | **219** | **1,413** |

### The 20 icons needing a custom Iconoir-style SVG (Stage B deliverable)

Drawn on Iconoir's own 24×24 grid, 1.5–1.75 stroke, round caps/joins, to sit visually indistinguishable from the shipped set — these are **not** redrawn Lucide icons, they are new icons designed to match Iconoir's house style:

| Icon | Usages | Used by | Why it's a gap | Priority |
|---|---|---|---|---|
| `IndianRupee` | 6 | E, G | Iconoir has Dollar/Euro/Pound/Yen, no Rupee — this is a **product-identity icon for an INR app** | **P0** |
| `Receipt` | 22 | E, G, S | No receipt glyph in Iconoir at all; highest-usage gap by far | **P0** |
| `ReceiptText` | 6 | E | Same family as `Receipt` | **P0** |
| `ReceiptIndianRupee` | 3 | E | Receipt + Rupee combined | **P0** |
| `Target` | 15 | E, S | No bullseye/target glyph; goals-feature identity icon | **P1** |
| `PieChart` | 6 | E, N | No pie/donut chart glyph | **P1** |
| `IdCard` | 4 | E | No ID-card glyph (searched "Id", "Passport") | P2 |
| `Layers` | 4 | E | No layers/stack glyph (searched "Layer", "Stack") | P2 |
| `Ticket` | 4 | G only | Ganesh Token Laddu identity — **not migrated by this epic**, listed for completeness | — |
| `Inbox` | 2 | G only | No inbox/tray glyph — **Ganesh-only, not migrated** | — |
| `CircleDot` | 1 | E | Radio-style dot-in-circle, not confirmed absent — re-verify before drawing | P3 |
| `CircleStop` | 1 | G only | **Ganesh-only, not migrated** | — |
| `CornerDownLeft` | 1 | E | Return/enter-key arrow | P3 |
| `Delete` | 1 | E | Backspace-key glyph | P3 |
| `FileQuestion` | 1 | E | Page with a question mark | P3 |
| `HandPlatter` | 1 | G only | Prasadam serving — **Ganesh-only, not migrated** | — |
| `PartyPopper` | 1 | E | No celebration/party glyph | P3 |
| `PawPrint` | 1 | E | Category glyph (pet spending); no paw print | P3 |
| `Baby` | 1 | E | Category glyph (baby/childcare spending) | P3 |
| `UserMinus` | 1 | E | Iconoir has `UserXmark` but not a minus variant | P3 |

**Priority key:** P0 = money-identity icons, draw first (blocks Stage G3's money/ledger area). P1 = feature-identity icons (goals, analytics). P2–P3 = long-tail, 1–4 usages each, draw opportunistically during Stage B. The 4 rows marked "Ganesh only / not migrated" don't block Expense work at all — they're listed only so the matrix stays a complete reference; Ganesh keeps rendering them as Lucide icons unchanged.

Out of the 20 gap icons, **16** are in Expense/shared scope (need drawing) and **4** are Ganesh-only (no action for this epic).

### Icons used identically across all three products (highest shared-impact rows)

These top the usage list and are reached through `components/common`/`components/ui` — they migrate for Expense via the `IconSet` context default, with zero behavioural change for Ganesh/Nutrition, which keep resolving to Lucide:

| Icon | Usages | Iconoir equivalent |
|---|---|---|
| `ChevronRight` | 95 | `NavArrowRight` |
| `X` | 52 | `Xmark` |
| `Plus` | 50 | `Plus` |
| `Wallet` | 42 | `Wallet` |
| `Sparkles` | 31 | `Sparks` |

### Duplicate Lucide names to merge to one semantic key (before any migration work starts)

Carried over from Phase 0 — these pairs/triples render the same picture under different Lucide names today, and should collapse to one entry in `components/icons/registry.ts` rather than being mapped twice:

- `AlertTriangle` / `TriangleAlert`
- `Home` / `HomeIcon` / `House`
- `CheckCircle` / `CheckCircle2`
- `Pencil` / `Edit3` / `SquarePen`
- `Image` / `ImageIcon`
- `Settings` / `Settings2`
- `BarChart3` / `LineChart` / `ChartLine`

---

## How this feeds Stage B and G1–G8

1. **Stage B** builds `components/icons/registry.ts` (semantic key → deep-imported Iconoir component) and draws the 16 Expense/shared custom SVGs listed above, starting with the 4 P0 money-identity icons.
2. **Stages G1–G8** each swap a named set of files' `lucide-react-native` imports for the `AppIcon`/registry call, per the Phase 0 area breakdown (navigation, dashboard, money/ledger, investments, analytics, planning, settings, shared). No new icon mapping decisions are made during G1–G8 — every decision is already recorded in this matrix; those stages are mechanical application of it.
3. The **ratchet test** (Stage G8's exit criterion) asserts the Expense-scoped `lucide-react-native` import count reaches zero, while the Ganesh (86 files) and Nutrition (10 files) counts stay exactly where the Phase 0 audit found them.
