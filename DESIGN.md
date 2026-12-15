---
name: GambitGym
description: Free, open chess opening trainer, built like a sports hall at night.
colors:
  hall-night: "#151413"
  panel: "#1d1b19"
  panel-raised: "#272421"
  line: "#34302c"
  line-strong: "#47423c"
  chalk: "#ece8df"
  chalk-muted: "#a3a097"
  maple: "#d4a764"
  maple-bright: "#e2bb80"
  maple-ink: "#1d1408"
  housing: "#0c0b0a"
  housing-raised: "#181614"
  housing-line: "#2d2925"
  housing-muted: "#a9a69d"
  led-amber: "#ffb21a"
  led-green: "#43d873"
  led-red: "#ff6a5c"
  tier-mistake: "#fb8a3c"
  bone: "#efe8da"
  court-light: "#e2c597"
  court-dark: "#a7794a"
  hall-day: "#ece5d7"
  panel-day: "#faf7f0"
  panel-day-raised: "#e4dbc9"
  ink-day: "#1c1a16"
  ink-day-muted: "#5b5649"
  maple-stained: "#8a5718"
typography:
  display:
    fontFamily: "Saira Condensed, Saira, system-ui, sans-serif"
    fontSize: "28px"
    fontWeight: 800
    lineHeight: 1.05
    letterSpacing: "0.02em"
  nav:
    fontFamily: "Saira Condensed, Saira, system-ui, sans-serif"
    fontSize: "16px"
    fontWeight: 700
    letterSpacing: "0.06em"
  label:
    fontFamily: "Saira Condensed, Saira, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 700
    letterSpacing: "0.07em"
  body:
    fontFamily: "Saira, system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.45
  move:
    fontFamily: "Saira, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 700
    fontFeature: "tnum"
  scoreboard:
    fontFamily: "Doto, ui-monospace, monospace"
    fontSize: "30px"
    fontWeight: 900
    lineHeight: 1
    letterSpacing: "0.04em"
  led-inline:
    fontFamily: "Doto, ui-monospace, monospace"
    fontSize: "17px"
    fontWeight: 900
    lineHeight: 1
    letterSpacing: "0.03em"
rounded:
  led: "3px"
  board: "4px"
  md: "6px"
spacing:
  gap: "16px"
  column: "20px"
components:
  button-primary:
    backgroundColor: "{colors.maple}"
    textColor: "{colors.maple-ink}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    padding: "12px"
  button-primary-hover:
    backgroundColor: "{colors.maple-bright}"
  button-secondary:
    backgroundColor: "transparent"
    textColor: "{colors.maple}"
    rounded: "{rounded.md}"
    padding: "9px 12px"
  nav-tab:
    textColor: "{colors.housing-muted}"
    typography: "{typography.nav}"
    padding: "0 14px"
  nav-tab-active:
    textColor: "{colors.chalk}"
  led-chip:
    backgroundColor: "{colors.housing}"
    textColor: "{colors.led-amber}"
    typography: "{typography.led-inline}"
    rounded: "{rounded.led}"
    padding: "3px 5px 2px"
  segmented-selected:
    backgroundColor: "{colors.maple}"
    textColor: "{colors.maple-ink}"
    rounded: "{rounded.md}"
---

# Design System: GambitGym

## Overview

**Creative North Star: "The Sports Hall Scoreboard"**

GambitGym is the sports hall at night. The board is the court, laid in maple; every number that matters hangs above it on the scoreboard, lit in amber dot-LEDs on a matte black housing. The rest of the hall stays quiet and warm-dark so the court and the scoreboard carry the eye. It refuses the category default of soft grey panels with one green accent and chat-app chrome.

Daytime mode is the same hall with the lights up: a bone-and-maple floor, while the scoreboard housing (header, number panels) stays dark. The world lends type, palette, density and one signature move; navigation, controls and layout stay the plain, familiar ones a working tool needs.

**Key Characteristics:**
- Amber dot-LED digits for shares, counts, results and codes, always on a dark housing panel.
- Maple court wood for the board and for every surface you press; nothing else is maple.
- Condensed athletic capitals for navigation, labels and titles; a plain sans for reading.
- Warm near-black neutrals, never blue-black slate.
- Flat panels with hairline borders; one soft shadow for raised panels and the board.

## Colors

A warm hall at night: near-black neutrals, one wood for action, and scoreboard lights for data.

### Primary
- **Maple** (#d4a764): primary buttons, selected segments and chips, outline buttons, focus rings, links. In daytime mode it darkens to **Stained Maple** (#8a5718) with white text so it keeps contrast on bone.
- **Court Light / Court Dark** (#e2c597 / #a7794a): the board squares (daytime #ecd3a8 / #b98757).

### Secondary
- **LED Amber** (#ffb21a): scoreboard digits, the active nav underline, last-move highlight (mixed to ~46%), text selection.
- **LED Green** (#43d873) and **LED Red** (#ff6a5c): mastered and missed only, always paired with a tick, a label or a strike so they never rely on hue alone.
- **Bone** (#efe8da): White's panel on the scoreboard strip and White's share of result bars.
- **Move-quality tiers**: brilliant cyan (#22d3ee), great violet (#8f96ff), best/excellent LED Green, inaccuracy amber (`--warn`), **Tier Mistake** (#fb8a3c; daytime #b9520c), miss/blunder LED Red. Always shown with their symbols (`!!`, `!`, `★`, `?!`, `?`, `✕`, `??`).

### Neutral
- **Housing** (#0c0b0a), **Housing Raised** (#181614), **Housing Line** (#2d2925): the header and every number panel, in both themes. Text on it is Chalk (#ece8df), secondary Housing Muted (#a9a69d).
- **Hall Night** (#151413) page ground; **Panel** (#1d1b19) cards; **Panel Raised** (#272421) hover rows, list items, segmented tracks; **Line** (#34302c) and **Line Strong** (#47423c) borders.
- **Chalk** (#ece8df) text and **Chalk Muted** (#a3a097) secondary text.
- Daytime: **Hall Day** (#ece5d7), **Panel Day** (#faf7f0), **Panel Day Raised** (#e4dbc9), **Ink Day** (#1c1a16), **Ink Day Muted** (#5b5649).

### Named Rules
**The Scoreboard Rule.** A number the player reads to decide (share, games, result, accuracy, evaluation, due count, mastered count, streak, ECO code) is a Doto digit in LED Amber on a Housing panel. Data drawings (the review heatmap, the evaluation graph) hang on the housing too. Prose numbers stay in Saira.

**The Maple Rule.** Maple means "you can press this" or "this is selected". A maple surface that does nothing is a defect.

**The Warm Dark Rule.** Neutrals carry a warm (red-yellow) cast; a cool blue-black ground is drift.

## Typography

**Display / Label Font:** Saira Condensed (600, 700, 800), self-hosted; athletic signage capitals for titles, navigation, field labels and primary buttons, always uppercase with open tracking.
**Body Font:** Saira (variable 100–900), self-hosted; plain and legible for descriptions, move lists and tables, tabular figures on.
**Digit Font:** Doto (variable), self-hosted; a dot-matrix face used only for scoreboard digits and codes, never below 17px.

### Hierarchy
- **Display** (Saira Condensed 800, 28px, 1.05, 0.02em, uppercase): the selected opening's name.
- **Nav** (Saira Condensed 700, 16px, 0.06em, uppercase): header sections; 14px on phones.
- **Label** (Saira Condensed 700, 13px, 0.07em, uppercase): field labels, panel headings, explorer source; primary buttons use 800 at 18–19px.
- **Body** (Saira 400, 15px, 1.45): descriptions and copy, 65–75ch measure where it runs long.
- **Move** (Saira 700, 14px, tabular): SAN moves in lists and tables.
- **Scoreboard** (Doto 900, 30px; 22px for the draw cell; 24px on phones): the White / Draw / Black strip.
- **LED inline** (Doto 900, 17–20px): reply shares, line numbers, due-count badge, mastered tally.

## Layout

The app shell is a full-width housing header (56px) over a centred main column (max 1360px, 20px padding; 12px on phones). The Openings page is a two-part grid: the finder (290–340px, sticky, full viewport height) and the detail panel; inside the detail, the board column (up to 470px) sits beside the side column (min 280px) holding Play as, Mode, the actions, Your lines and the explorer table. Gaps are 20px between columns and 16–18px between stacked groups. Below 860px everything stacks: finder, then board, then side column. Below 820px the header becomes two rows: brand and controls, then a sideways-scrolling nav whose right edge fades.

## Elevation & Depth

Flat panels separated by hairline borders and tonal steps (Hall → Panel → Panel Raised), with one ambient shadow for raised panels and the board. The housing is never shadowed; it is the darkest plane.

**Shadow Vocabulary**
- `0 2px 4px rgba(0,0,0,.3), 0 14px 30px -12px rgba(0,0,0,.6)`: finder, detail panel, board (daytime: `0 1px 3px rgba(60,44,20,.1), 0 12px 26px -14px rgba(60,44,20,.35)`).
- `0 6px 16px -8px` maple at 70%: primary button hover only.

## Shapes

Crisp, low radii: 6px for panels, buttons, inputs and rows; 4px for the board; 3px for LED chips. Chips in the finder stay fully rounded (pills). Borders are 1px hairlines; outline buttons use 1.5px maple. Selected list rows take a full maple tint and a 1px maple outline, never a side stripe.

## Components

**Primary button.** The maple slab: maple fill, maple-ink text, Saira Condensed 800 caps (0.06em); hover brightens to Maple Bright with a soft maple shadow; press scales to 0.975; disabled drops to 45% opacity.

**Secondary button.** Maple outline (1.5px), maple text, transparent fill; hover fills with maple at 14%.

**Header navigation.** Tabs on the housing in Saira Condensed caps, Housing Muted at rest, Chalk on hover with a Housing Raised fill; the active tab gets a 3px LED Amber underline. The Review due count is an LED badge (Doto, amber on black). Header controls sit on Housing Raised with Housing Line borders; their popovers keep the page theme.

**Segmented control.** A Panel Raised track; the selected segment is a maple slab with maple-ink text.

**Scoreboard strip (signature).** Directly above the board: White on a Bone panel (left), Draw in the centre cell, Black on the housing (right), each percentage in Doto. The player's side reads "· you". Book positions with no results show dimmed "––" digits. Digits light up in four steps (280ms) when they change.

**Day scoreboard (Review).** Due today, Total cards, Mastered (LED Green) and Streak in one housing panel split by Housing Line hairlines; 40px digits (32px on phones, 2×2 grid); the due count lights up when it changes.

**LED heatmap (Review).** Twelve weeks as a dot-matrix board on the housing: 16px round dots (14px on phones), 5px apart, LED Amber at 7% / 30% / 55% / 80% / 100% for activity levels.

**Accuracy scoreboard (Game Review).** White on the Bone panel and Black on the housing with "Accuracy" in the centre cell, one-decimal percentages in Doto (28px), the player's side marked "· you". Replaces gauges and rings.

**Evaluation strip and graph (My Games).** The strip is a Bone-on-Housing bar with the evaluation as an LED chip; the graph sits on a housing panel with an LED Amber line, a faint bone wash above the zero line and tier-coloured dots.

**Icons.** First / previous / next / last as filled SVG on a 16px grid (`StepIcon`), and tick, retry, caret, note, external-link and arrow icons on a 12px grid (`Icons.tsx`). Any button holding an icon lays it out in one centred row (6px gap); icon-only buttons carry an aria-label.

**Count strip (Repertoire).** Lines, moves and gaps as LED digits with condensed-caps units, in one housing strip split by hairlines; the gap count turns LED Red when there are gaps.

**Numbered line rows (Variation trainer, Your lines).** Panel Raised rows led by an LED number chip (Housing Muted at rest, LED Amber for the current line, LED Green when mastered), the moves in Saira 600, and a state at the end: tick + "mastered", retry icon + "retry" (amber), or "NOW" in maple caps. The current row takes a maple outline.

**Engine tags and evaluation bar.** Tags are 3px-radius condensed-caps chips; the engine's level is a housing chip with an LED digit. The evaluation bar is Bone over Housing with its number in condensed caps (LED Amber on the dark side).

**Board arrows and highlights.** Arrows drawn by the app (repertoire moves, drill hints, the Home demo) are scoreboard black (rgba 12, 11, 10) at 0.78–0.9, weaker for less-played moves; amber disappears on maple. Last-move and selected squares are LED Amber mixed to 46% and 62%.

**Drill counters and run summary.** In a drill, the move number and the mistake count sit in small housing chips beside their labels (mistakes turn LED Red above zero and light up when they change). The end-of-run summary (your moves, mistakes, hints) is one housing scoreboard with 32px digits.

**Admin dashboard.** The four headline numbers share one housing scoreboard (36px digits; 2×2 below 900px, stacked below 540px); the daily activity chart sits on the housing with LED Amber bars for visitors and Bone bars for practice, dates in condensed caps (every other date on narrow screens); ranks, ECO codes and counts in lists are housing chips.

**Popups.** Modals sit on a warm near-black scrim (rgba 12, 11, 10, 0.62–0.7) with no blur; titles are condensed caps; the close button is a 32px square with the SVG close icon; selected tabs are maple slabs. Announcements are outlined in their tone's colour with a housing tag. Codes and ranges inside popups (ECO ranges, counts) are housing chips; White/Black chips are Bone and Housing.

**Outlined callouts.** Status lines, notes, privacy cards and move explanations are tinted and outlined in their tone's colour, never marked with a stripe on one side.

**LED chip.** Housing background, LED Amber Doto digits, 3px radius; used for explorer shares, line numbers and the mastered tally (LED Green when it counts mastered lines). Lights up in steps on mount.

**Your lines list.** Panel Raised rows: LED line number, moves from where the line leaves the opening (truncated with a title tooltip), and a state: LED Green tick with "mastered", or muted "not yet clean". Empty state explains that Build & rep all variations creates the lines.

**Explorer table.** Condensed-caps source label, bold SAN moves, LED shares, and a three-part result bar (Bone / grey / Housing) with numbers printed inside segments of 15% or more.

## Do's and Don'ts

### Do:
- **Do** put decision numbers in Doto on a Housing panel (#0c0b0a) in both themes.
- **Do** reserve Maple (#d4a764, daytime #8a5718) for things you press and selected states.
- **Do** pair LED Green (#43d873) and LED Red (#ff6a5c) with a tick, label or strike.
- **Do** keep neutrals warm (Hall Night #151413, Panel #1d1b19).
- **Do** self-host every font under `public/fonts` (the production CSP allows only `font-src 'self'`).
- **Do** let digits light up in steps (`led-on`, 280ms, `steps(4)`) and rely on the global reduced-motion rule to switch it off.
- **Do** put a heading's context line (platform, family, side) under the heading in muted body text, never above it.
- **Do** group repeated feature blurbs into one panel split by hairlines rather than a grid of identical cards.
- **Do** put category tags beside or after their heading, as housing chips with LED Amber condensed caps.

### Don't:
- **Don't** use Doto for prose, labels or anything under 17px.
- **Don't** add wood grain, LED glow halos, chalk or bevel textures; the world is flat colour and real type.
- **Don't** put a maple fill on decorative surfaces or headings.
- **Don't** mark selected rows, callouts or cards with a stripe on any one side; use a full tint and outline.
- **Don't** use Unicode glyphs as icons; draw them as SVG on a 16px grid.
- **Don't** show a percentage as a ring or gauge; put the digits on the scoreboard.
- **Don't** set chess moves in a monospace face; moves are Saira 700 with tabular figures.
- **Don't** drift the dark theme to blue-black slate.
