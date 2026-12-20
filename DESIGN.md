# Dean Ryans SmartClock Design System

## Design Read
Utilitarian field-operations time-clock and crew-management web app for Dean Ryans Landscape / Property Maintenance (Ottawa landscaping and snowploughing crews punching in/out on phones outdoors, plus managers reviewing attendance and payroll on phone or desktop). High-contrast, tactile, architectural light theme grounded in Dean Ryans crimson (#B91C1C) and deep charcoal ink (#141518) on cool stone-white surfaces.

## 01. Color System (Three Tiers)

### Primitive & Semantic Tokens (defined in src/app/globals.css)
| Token | Value | Role | Contrast Notes |
|---|---|---|---|
| --surface-canvas | #F4F4F2 | App background (cool stone) | Base canvas |
| --surface-panel | #FFFFFF | Cards, header, keypad keys, inputs | Elevated surface |
| --surface-subtle | #ECECE9 | Recessed wells, table headers, ghost controls | Secondary fill |
| --surface-hover | #E4E4DF | Pointer hover background | Hover only on fine pointers |
| --ink-primary | #141518 | Headings, primary copy, KPI numbers, PIN digits | 18.0:1 on white |
| --ink-secondary | #3F434A | Labels, secondary copy, inactive nav tabs | 10.1:1 on white |
| --ink-muted | #595F69 | Helper text, subtitles, timestamps | 6.3:1 on white, 5.7:1 on canvas (WCAG AA pass) |
| --border-subtle | #E2E2DE | Hairline dividers, card borders, key borders | 1px structural separation |
| --border-strong | #C7C8C2 | Input borders, interactive outlines | Clear control edges |
| --brand-primary | #B91C1C | Primary CTA, active tab underline, filled PIN slots | 6.4:1 with #FFFFFF text |
| --brand-primary-hover | #991B1B | Primary CTA hover | Fine pointer only |
| --brand-tint | #FEF2F2 | Delete key tint, error banners | Pairs with --brand-primary |
| --brand-border | #FECACA | Error/delete borders | Semantic error outline |
| --status-ok | #15803D | Active clocked-in, approved status | Pairs with #F0FDF4 / #BBF7D0 |
| --status-warn | #B45309 | Pending approval status | Pairs with #FFFBEB / #FDE68A |

### Color Rules
- Never use raw #94a3b8 or #cbd5e1 for readable text (fails WCAG AA). Always use --ink-muted (#595F69) or darker.
- Never use violet/purple gradients, cyan-on-dark, or decorative glows.
- Keep the crimson accent focused on primary actions, active navigation state, and filled PIN indicators (at most ~4 accent touchpoints per viewport).

## 02. Typography
- Primary UI sans: Barlow (400, 500, 600, 700, 800) via next/font/google (--font-barlow). Industrial signage clarity for field crews.
- Monospace: JetBrains Mono (400, 500, 600, 700) via next/font/google (--font-jetbrains-mono). Used for PIN digits, elapsed timers, hours, timestamps, and tabular KPI counts.
- All numeric metrics, hours, and clocks must use font-variant-numeric: tabular-nums.
- Inputs and selects must remain >= 16px font-size to prevent iOS Safari zoom on focus.
- Functional UI text must be >= 12px (never 10px/11px illegible micro-labels).

## 03. Spacing, Layout & Viewport
- 4px base grid (4, 8, 12, 16, 20, 24, 32, 48).
- App shell uses min-height: 100dvh, overscroll-behavior-y: none, scrollbar-gutter: stable, and safe-area-inset padding for notched phones.
- Header and navigation bar constrain inner content to max-width: 1200px so desktop layouts stay cohesive rather than stretching edge-to-edge.
- Tap targets on mobile controls and PIN keys must be >= 44px (PIN keys >= 56px tall).
- Worst-case content resilience: apply min-width: 0 and overflow-wrap: anywhere on employee names, site labels, and notes; flex-shrink: 0 on icons, badges, and action buttons; white-space: nowrap on badges.

## 04. Elevation & Radius
- Flat: 1px solid var(--border-subtle), no shadow.
- Raised (cards, PIN container): 1px solid var(--border-subtle) + 0 1px 2px rgba(20, 21, 24, 0.05), 0 1px 1px rgba(20, 21, 24, 0.03).
- Floating (modals): 0 18px 48px rgba(20, 21, 24, 0.16).
- Radii: --radius-sm (6px), --radius-md (10px), --radius-lg (14px).

## 05. Motion & Interaction Polish
- Easing tokens:
  - --ease-out: cubic-bezier(0.23, 1, 0.32, 1)
  - --ease-in-out: cubic-bezier(0.77, 0, 0.175, 1)
- Never use transition: all. Always specify exact properties (transform, opacity, background-color, border-color, color).
- UI transitions stay between 120ms and 220ms.
- Press feedback: transform: scale(0.97) on :active for buttons, PIN keys, and tabs.
- Gate all hover transitions inside @media (hover: hover) and (pointer: fine).
- Set -webkit-tap-highlight-color: transparent, touch-action: manipulation, and user-select: none on buttons, tabs, and PIN keys.
- Respect @media (prefers-reduced-motion: reduce) by removing transform motion while preserving subtle opacity/color transitions.

## 06. Component Anti-Slop Rules
- No decorative icon circle/tile stacked above card or section headings (e.g. remove red circle above Clock In / Out heading).
- No colored left-stripe borders on rounded cards.
- No uppercase eyebrow pills above headings.
- No pulsing dots unrelated to live telemetry.
- Native select controls must display a crisp right-aligned chevron icon so they clearly read as dropdowns.
