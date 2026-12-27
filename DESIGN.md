# VesperLens Design System (`DESIGN.md`)

VesperLens is a team-oriented cyberspace asset mapping console supporting **360 Quake v3**, **ZoomEye v2**, and **FOFA v1**. The interface prioritizes information density, instant scannability, visual restraint, and zero decorative clutter.

---

## 1. Visual Direction

- **Aesthetic**: Precision technical workspace (Zinc neutral canvas + single customizable accent, default Indigo `#6366f1` dark / `#4f46e5` light).
- **Opening format**: Direct-to-workspace console. Every route opens straight into live data, controls, or forms — never marketing hero banners or pre-heading eyebrow tags.
- **Surfaces**: Prefer `1px` hairline dividers (`divide-y divide-border/70`) and subtle tinted fills (`bg-muted/35`) inside cards instead of nesting bordered cards inside cards.

---

## 2. Color Tokens

All runtime theme tokens are controlled via CSS variables on `:root` / `.dark` (see `frontend/src/index.css` & `frontend/src/lib/theme.ts`):

| Token | Default Dark (Zinc) | Default Light (Zinc) | Usage |
| :--- | :--- | :--- | :--- |
| `--background` | `#09090b` | `#fafafa` | App canvas |
| `--card` / `--popover` | `#111114` | `#ffffff` | Primary panels, opaque dropdowns & modals |
| `--muted` | `#1a1a20` | `#f4f4f5` | Subtle tinted regions & segmented tracks |
| `--border` | `#27272f` | `#e4e4e7` | Hairline structural separators |
| `--foreground` | `#fafafa` | `#09090b` | Primary text |
| `--muted-foreground` | `#a1a1aa` | `#71717a` | Secondary labels (WCAG AA compliant) |
| `--primary` | `#6366f1` | `#4f46e5` | Primary CTA, active nav indicator, focus ring |

Semantic source accents are reserved strictly for engine identification and status indicators:
- **360 Quake**: Cyan (`cyan-400` / `cyan-500`)
- **ZoomEye**: Violet (`violet-400` / `violet-500`)
- **FOFA**: Amber (`amber-400` / `amber-500`)
- **Status**: Emerald (online/cache/resolved), Amber (warning/pending), Rose (critical/error)

---

## 3. Typography & Scale

- **Font families (max 2)**:
  1. System UI sans (`-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", ...`) for all UI prose, headings, labels, and numeric counters.
  2. Monospace (`font-mono`) **strictly** for technical literals: IP/CIDR, domains, ports, search syntax DSL, hashes, timestamps, and raw JSON.
- **Numeric alignment**: Use `tabular-nums` for KPI counters, quotas, percentages, and pagination numbers rather than monospace.
- **Size discipline**:
  - Page `<h1>`: `20px` (`text-xl font-semibold tracking-tight`)
  - Section / Card title: `15px–16px` (`text-base font-semibold`)
  - Body / Table cells / Controls: `14px` (`text-sm`) or `13px` (`text-[13px]`)
  - Compact metadata / Badges / Table headers: `12px` (`text-xs`) — avoid `< 12px` micro-text.
- **Casing**: Sentence case everywhere. No `ALL CAPS` tracked-out labels or table headers.

---

## 4. Layout & Responsive Breakpoints

- **Viewport**: Root shell uses `h-[100dvh]` for iOS Safari & mobile safety.
- **Desktop (`>= 1024px`)**: Fixed collapsible sidebar (`240px` expanded / `68px` icon rail), single-line `56px` topbar (`relative z-30` opaque surface) with breadcrumbs, clickable engine quota popovers, quick dark/light toggle, and user menu.
- **iPad (`768px–1023px`)**: Auto-compact icon sidebar rail by default, toggleable to full width; balanced 2-column dashboard grids; collapsible Facets drawer on SearchPage.
- **Mobile (`< 768px`)**: Slide-over navigation drawer, compact topbar quota summary popover, horizontally scrollable tables (`min-w-[640px]`), and viewport-capped dialogs (`max-h-[90dvh]`).

---

## 5. Motion & Interaction Rules

- **Explicit properties only**: Never use `transition-all`. Use `transition-colors`, `transition-[width]`, `transition-[height]`, or `transition-transform`.
- **Timing**: Brisk `150ms–200ms` with smooth ease-out (`cubic-bezier(0.22, 1, 0.36, 1)`).
- **Accessibility**: Always respect `@media (prefers-reduced-motion: reduce)`.
- **Actions**: One clear primary CTA per form/section; use segmented controls, tabs, or switches for mode and filter selection.
