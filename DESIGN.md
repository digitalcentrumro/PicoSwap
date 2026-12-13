# PicoSwap design system

The look: a deep green-black canvas with a soft mint aurora, content sitting **directly on the canvas**, and very few cards. It should feel fast. Every touch gets instant feedback, and content arrives with short, confident motion.

Kept from the original brand: the logo (three skewed mint bars + `picoswap.xyz` wordmark in Instrument Sans) and the mint/dark palette.

## Design v2 (2 Dec 2026)

`src/styles/design-v2.css` is loaded last and overrides the tokens below: **Geist** for the interface (Instrument Sans only on the wordmark, `--wordmark`), a **neutral ink** canvas (`--bg #0a0b0b`, neutral hairlines) instead of green-tinted surfaces, mint kept for the main action, the active item and live data. New work: use `--fs-*` sizes, weights 450/550/600/650, `tabular-nums` on data. The desktop landing page ("/") lives in `LandingPage.tsx` + `src/styles/landing.css`; the docs' desktop layer in `src/styles/docs-v2.css`.

## Files

| File | What lives there |
|---|---|
| `src/styles/base.css` | Tokens, reset, primitives (buttons, inputs, segmented control, chips, metrics, tables, skeleton, dialogs, motion keyframes) |
| `src/styles/shell.css` | Header, sliding nav, mobile tab bar, footer, toasts, page transition |
| `src/styles/page-*.css` | One file per page. Page files only style their own classes. |
| `src/styles/global.css` | Font import + `@import` list. |

Don't put page styles in base/shell. Don't nest folders under `src/styles` (Vite's CSS import resolution breaks on `./sub/file.css`).

## Rules

1. **No box-in-box.** Use `.panel` for at most one level of grouping, and only when the grouping means something (a form, a chart, a table). Inside a panel, separate things with spacing, hairlines (`border-top: 1px solid var(--line)`) or `.inset` wells, never another bordered card.
2. **No hard borders.** Surfaces get `box-shadow: inset 0 0 0 1px var(--line)` (hairline ring) plus `inset 0 1px 0 var(--highlight)` (top light). Lines are mint-tinted (`--line`, `--line-strong`).
3. **Hierarchy through type, not boxes.** Page titles: `.page-heading h1` (big, tight tracking). Section titles: `h2` 19px/650. Labels: 11.5px uppercase `.eyebrow` (mint) or `--text-3` (neutral). Body copy uses `--text-2`. Numbers use `font-variant-numeric: tabular-nums` (`.num`) or `var(--mono)` for addresses/hashes.
4. **Big numbers are heroes.** Key figures use `.metric` (label + large number). Don't wrap each metric in its own card; lay metrics out in a row/grid separated by space or hairlines.
5. **Pills, not rectangles,** for buttons, chips, segmented controls and nav. Radii: `--r-sm` 11, `--r-md` 15, `--r-lg` 22 (panels), `--r-xl` 30 (hero cards), `--r-pill`.
6. **Color.** Mint (`--mint`) is the only accent. Use it for the primary action, the active state and live data, not decoration. Status colors: `--up`, `--down`, `--warn` with matching `*-soft` backgrounds. Both themes must work: use tokens only, no raw hex in page files (exception: hard-coded third-party logo treatments).

## Motion

- Tokens: `--ease-out` (default), `--ease-spring` (things you touch or that pop in), `--t-fast` 120ms, `--t-base` 200ms, `--t-slow` 360ms.
- **Every pressable element**: hover = slight lift/brighten, `:active` = `scale(.96)` with a 60ms transition. Buttons from base.css already do this.
- **Entrances**: the page container already animates on navigation (`.page-enter`). For groups use `.reveal` on the parent and `style={{ '--i': n }}` on children (stagger 45ms). Table rows stagger in automatically.
- **Loading**: prefer `.skeleton` blocks shaped like the content over spinners or "Loading…" text.
- **Hover detail**: `.spotlight` on a `position: relative` surface adds a cursor-following glow (no JS needed per element).
- Keep animations to `transform`, `opacity` and `filter`. `prefers-reduced-motion` is handled globally.

## Primitives cheat-sheet

`.panel` · `.glass` · `.inset` · `.spotlight` · `.primary-button` · `.secondary-button` · `.ghost-button` · `.icon-button` · `.segmented` (children `button[aria-pressed|aria-selected]`) · `.chip` `.chip-up` `.chip-down` `.chip-warn` · `.live-dot` · `.metric` · `.eyebrow` · `.gradient-text` · `.skeleton` · `.spinner` · `.reveal` · `.positive` / `.negative` · `.text-link` · `.mono` · `.num` · tables (`table`, `th`, `td`, `.table-scroll`, `.table-heading`, `.table-pagination`, `.empty-table`, `.sort-heading`).

## Responsive

Breakpoints: 860px (mobile nav: bottom tab bar, header without nav), 560px (phones). Tables that don't fit become stacked cards on phones, or scroll horizontally inside `.table-scroll`. Nothing may cause horizontal page scroll. Leave room for the bottom tab bar (the shell already pads the page).
