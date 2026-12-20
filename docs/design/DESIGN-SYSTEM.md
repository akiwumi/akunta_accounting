# Akunta Design System: Mobile Reference

Source: three reference screens (Cards, Analytics, Home/Transactions) in the "Zenvest" mobile app style. This system keeps their layout, soft palette, type voice, chart language and navigation, and maps them onto Akunta's accounting screens.

Tokens live at the top of [app/globals.css](../../app/globals.css). Components read those variables, never raw hex.

---

## 1. Principles

1. **Soft atmosphere, sharp data.** The page is a pale sky-to-white wash. Figures and labels are near-black so numbers stay the strongest thing on screen.
2. **Glass for containers, white for work.** Cards float on the sky as frosted glass. Transaction lists and forms sit on solid white sheets so dense data stays legible.
3. **No divider lines.** Rows are separated by whitespace. Containers are defined by translucency and radius.
4. **Black is the only accent.** Primary actions, the active nav item, chart callouts and the highlighted series are all ink. Green and red appear only to signal income and expense.
5. **One soft shadow family.** Shadows are tinted teal-grey, never pure black, and kept low.

---

## 2. Color

### Atmosphere
| Token | Value | Use |
|---|---|---|
| `--sky-top` | `#dcecf0` | Top of page wash |
| `--sky-mid` | `#eef5f6` | Middle of page wash |
| `--sky-bottom` | `#f7f8f8` | Bottom of page, behind sheets |

The page background is `--sky-gradient`, a soft diagonal from aqua to near-white. Apply it with `.ds-page`.

### Surfaces
| Token | Use |
|---|---|
| `--surface-glass` (46% white) | Summary cards, balance card, chart panels |
| `--surface-glass-strong` (72% white) | Bottom nav bar, top bars on scroll |
| `--surface-solid` (#fff) | Transaction sheet, modals, round action buttons |
| `--surface-muted` (28% white) | Icon tiles behind merchant logos |

### Ink
| Token | Value | Use |
|---|---|---|
| `--ink` | `#111214` | Headings, amounts, primary buttons, active nav, chart callouts |
| `--ink-2` | `#3c4145` | Body text, filter pill text |
| `--ink-muted` | `#8a9095` | Labels, meta line, inactive nav, axis labels |
| `--ink-faint` | `#c4c9cc` | Disabled, inactive chart ticks |

### Money and status
| Token | Value | Use |
|---|---|---|
| `--income` | `#2e9b5f` | Positive amounts, "Income" tag |
| `--expense` | `#d9473f` | Negative amounts, "Transfer" tag when outgoing |
| `--alert-dot` | `#ff4d4f` | Notification badge dot only |

Income and expense use soft tints (`--income-soft`, `--expense-soft`) behind their tags. Do not use saturated green or red for backgrounds.

### Category swatches
Food `#f2a33a`, Health `#e8457a`, Utility `#3fb0c9`, Shopping `#7b6cf0`, Travel `#46b182`. Use them only on the small icon tile for a category, never as a bar or text color.

---

## 3. Typography

**Family: Outfit.** The reference uses a geometric, rounded sans with open counters and a light-to-medium weight range. Outfit is the closest match we identified. **Confirm this against the source file before shipping.** If it is wrong, change `--font-body` in `app/globals.css` and the `Outfit` import in `app/layout.tsx`.

Load it through `next/font/google` as `--font-outfit`, replacing Manrope for the new surfaces. Noto Serif and Inter are not used by this system.

| Role | Size | Weight | Example |
|---|---|---|---|
| Display | 40px | 500 | "$40,500.80" balance |
| H1 | 32px | 500 | "Analytics", "Cards", "Welcome to Zenvest" |
| H2 | 20px | 500 | "My Income", "Transactions" |
| Title | 17px | 500 | "Starbucks", "Netflix" |
| Body | 15px | 400 | Button labels, card titles |
| Small | 13px | 400 | Meta line: "Food & Drink • Nov 12, 26" |
| Micro | 11px | 400 | Nav labels, axis ticks |

**Currency format.** The whole amount is in ink, and the cents are in `--ink-muted` (`.ds-num-cents`). Use tabular numerals on every figure (`.ds-num`). Keep tracking tight on display sizes (`--tracking-tight`).

---

## 4. Layout

- **Gutter:** 20px on each side of every mobile screen (`--gutter`).
- **Header row:** page title left, round icon buttons right (notification bell, avatar). Height about 56px, aligned to the status bar.
- **Vertical rhythm:** 24px between sections, 16px between a section title and its content, 12px between rows.
- **Summary block:** label, then a large figure, then a change line ("▲ 6.9% from last week"), then the chart.
- **Sheet:** a white rounded panel (`.ds-sheet`, 32px top radius) with a 4px grab handle, a title row with filter and search icons, then a list.
- **Card stack:** the cards on the Cards screen overlap vertically with the lower ones faded. Keep that depth cue for account and card lists.

### Desktop note
Akunta is also used on desktop. Keep the same tokens and sheet metaphor, but place the nav in a left rail with the same item order and icon style, and widen the summary cards into a row.

---

## 5. Navigation

### Bottom navigation (mobile)
Five items, equal width, spaced with `justify-content: space-between`.

| Order | Label | Icon style |
|---|---|---|
| 1 | Home | Rounded house outline |
| 2 | Statistic / Analytics | Bar and line chart outline |
| 3 | Card | Stacked card outline |
| 4 | Activity | Pulse line in a rounded square |
| 5 | Settings | Gear outline |

- Icons are 24px outline, 1.5px stroke, rounded caps.
- Inactive: icon and label in `--ink-muted`.
- Active: icon filled or heavier and label in `--ink`, weight 600.
- Bar: `.ds-nav`, glass-strong, 1px top hairline, no shadow beyond `--shadow-nav`.

Akunta's own sections map onto these five: Home (dashboard), Analytics (reports, VAT), Card (receipts and banking), Activity (journal and transactions), Settings.

### Top bar
Title on the left in H1. Icon buttons on the right are 44px circles with `--surface-glass` and a hairline border. A small red dot marks unread notifications.

### Filter pills
Right-aligned within a section header. Use `.ds-select` with a chevron. Options are short ("This week", "This month").

### Segmented and sheet controls
Filter and search icons sit in a row above a list. They use `--surface-glass` circles with no border.

---

## 6. Components

### Buttons
| Variant | Class | Look |
|---|---|---|
| Primary | `.ds-btn .ds-btn-primary` | Solid ink, white text, pill, 48px |
| Secondary | `.ds-btn .ds-btn-secondary` | White, ink text, pill |
| Ghost | `.ds-btn .ds-btn-ghost` | Glass, hairline border, pill |
| Round action | `.ds-action` | 64px white circle, icon only, label below |

Full-width pills are used for the main action on a screen. "Add to Apple Wallet" in the reference is the primary example: a black full-width pill stacked above a white pill.

### Action row
Three round actions in an even row (Show PIN, Card Details, Freeze Card), each with a caption below in `--ink`, 13px.

### Summary card
`.ds-glass`. Radius 24px, glass fill, hairline white border, soft tinted shadow. Holds a currency tag with flag or symbol, a label, the balance, and a secondary row for account number and date.

### Card face
Rounded 24px, pastel glass with a soft pink, amber and blue ribbon behind the content. Title top-left, chip and contactless icon top-right, "Physical Card" label and masked number bottom-left, network mark bottom-right. Use it for bank accounts and corporate cards.

### Transaction row
`.ds-row` with a 44px icon tile (`.ds-row-tile`) on the left. Title and meta stacked in the middle. Amount right-aligned with a tag below. Income amounts use `--income`. Outgoing amounts use `--ink`, and the tag is `.ds-tag-expense`.

### Date group label
"Yesterday", "Nov 11": 13px in `--ink-muted`, sits above its rows with 12px top margin.

### Tag
`.ds-tag` for "Income" or "Transfer". Pill, 11px, soft tint background matching its color.

### Inputs
Fields are white, 52px tall, 16px radius, with a 1px `--line` border and no inner shadow. Focus adds a 1px `--ink` border. Labels sit above in `--ink-muted`, 13px.

### Tooltips and chart callouts
`.ds-callout`. Black pill, white text, 13px, with a short stem pointing to the data point.

---

## 7. Charts

The reference charts follow five rules. Apply them to every graph in Akunta, including VAT, reconciliation and year-end.

1. **Lines are thin and smooth.** Stroke width 1px for context series, 2px for the highlighted series. Use smooth curves (monotone cubic), never straight segments on time series.
2. **One ink series.** Highlight the selected series in `--chart-ink` and draw the others in `--chart-soft-1` and `--chart-soft-2`. Do not use color to distinguish series.
3. **Bars are striped.** Non-active bars are a field of thin vertical lines in `--chart-soft-2`, fading in height toward the edge. The active bar is solid `--chart-ink`. This is the signature income chart.
4. **Marker and callout.** The active point gets a 6px ink dot, a hairline vertical guide down to the axis, and a `.ds-callout` with the value.
5. **Axes are quiet.** No gridlines beyond `--chart-grid`. Axis labels are 11px in `--ink-muted`, and the active label is `--ink` with weight 600.

For positive and negative change, use the number with an arrow: ▲ in `--income`, ▼ in `--expense`, followed by the percentage in ink and the period in `--ink-muted`.

For Akunta specifically: keep the striped bar for weekly or daily income, use the smooth multi-line chart for monthly expenses by category, and use the callout for the selected point only.

---

## 8. Iconography

- Outline style, 24px grid, 1.5px stroke, rounded joins and caps.
- Icons sit on a 44px circular or rounded-square tile when they label a category.
- Merchant and bank marks use their real brand color on a white tile.
- Do not mix filled and outline icons in one nav bar.

---

## 9. Motion

- Easing: `--ease-out`. Durations: 180ms for press feedback, 280ms for state changes, 420ms for sheet and page transitions.
- Press: scale to 0.98. No color flash.
- Sheets slide up from the bottom with a fade.
- Charts draw their line left to right once on mount, then update in place.

---

## 10. Elevation

Depth comes from translucency and a soft shadow, not from borders.

- `--shadow-card`: glass cards and round actions.
- `--shadow-float`: the card stack when a card is raised, and modal panels.
- `--shadow-nav`: bottom nav.

Shadows are tinted with a teal-grey (`rgba(40, 70, 80, …)`). Never use pure black shadows.

---

## 11. Do and don't

**Do**
- Keep the sky background behind every mobile screen.
- Keep one black primary action per screen.
- Put numbers at the largest size on the screen.
- Use whitespace to separate rows.

**Don't**
- Don't add divider lines between rows.
- Don't use saturated color fills for backgrounds or buttons.
- Don't use the cream editorial palette or Noto Serif from the old `Design.md` on these surfaces.
- Don't place more than one black pill on a screen.

---

## 12. Rollout

1. Done: Outfit is loaded in `app/layout.tsx` as `--font-outfit`.
2. Done: the tokens are in `app/globals.css`, with legacy names aliased to the new values.
3. Apply `.ds-page` to the app shell, and move the bottom nav and top bar onto `.ds-nav` and the header pattern.
4. Restyle the dashboard and the transaction sheet first, since they match the references most closely.
5. Move the remaining accounting screens across, then retire the old tokens in `app/globals.css`.

The existing `Design.md` describes the previous editorial system and is left unchanged until rollout is complete.
