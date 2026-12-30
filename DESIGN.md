# VesperLens Design System (`DESIGN.md`)

VesperLens is a team-oriented cyberspace asset mapping console supporting **360 Quake v3**, **ZoomEye v2**, and **FOFA v1**. The interface prioritizes information density, instant scannability, visual restraint, and zero decorative clutter.

---

## 1. Visual Direction

- **Design system**: [IBM Carbon](https://carbondesignsystem.com/) (`@carbon/react`, `@carbon/icons-react`) in its default style. No custom palette.
- **Opening format**: Direct-to-workspace console. Every route opens straight into live data, controls, or forms — never marketing hero banners or pre-heading eyebrow tags.
- **Components first**: Use a Carbon component where one exists. Shared layout classes are prefixed `vl-` and live in `frontend/src/styles/_app.scss`; Tailwind utilities are for layout only.

---

## 2. Themes and Color

- Light is Carbon **White**, dark is **Gray 100**, plus follow-system. The theme is a Carbon zone class (`cds--white` / `cds--g100`) on `<html>`.
- Colors come from Carbon tokens (`var(--cds-…)`), never hex literals.
- Engines and statuses are told apart with Carbon `Tag` colors, always together with a text label.

---

## 3. Typography

- IBM Plex Sans and IBM Plex Mono, self-hosted from `@ibm/plex-*` (no CDN calls).
- Monospace only for technical literals: IP/CIDR, domains, ports, query syntax, hashes and raw JSON.
- Sizes follow Carbon type styles; use `tabular-nums` for counters and quotas.

---

## 4. Navigation and Layout

- **Top header** is the only global navigation: 工作台 / 测绘 / 目标企业 / 资产 / 记录 / 设置. Global actions on the right: command palette (⌘K / Ctrl+K), AI assistant, alerts, theme, account.
- **Left column** only where a page picks a subject from a list: target enterprises, projects in the asset ledger, settings sections.
- **Tabs** switch between views of one subject (assets, records, a target enterprise, open queries).
- **Side panels**: the AI assistant docks on the right of any page; asset details dock beside the result table on wide screens and become a modal panel below 66rem.
- **Narrow screens**: header links move behind the menu button, left columns stack above the content, the settings sections become one row that scrolls sideways, and tables scroll horizontally.

---

## 5. Motion & Interaction Rules

- Keep Carbon's own motion; respect `@media (prefers-reduced-motion: reduce)`.
- One clear primary action per form or section; use content switchers, tabs or toggles for mode and filter selection.
