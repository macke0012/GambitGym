# Handoff: GambitGym (Opening Trainer)

Read this before you touch anything. It lets a new agent pick up the work if the current session stops.

**Project folder:** `/Users/macke/chess-opening-trainer`. All paths below are relative to this folder. This file is `/Users/macke/chess-opening-trainer/HANDOFF.md`.

## What this is

GambitGym is a web app for learning chess openings by playing them against the computer. The stack is Vite 8, React 19, TypeScript 7, chess.js 1.4, react-chessboard 5 and vitest 5. The app runs in the browser with optional Supabase cloud sync.

```bash
cd /Users/macke/chess-opening-trainer
npm install
npm run dev          # http://localhost:5173
npm test             # vitest
npx tsc -b           # typecheck
npm run build        # production build
```

**GitHub remote:** `git@github.com:macke0012/GambitGym.git` (`https://github.com/macke0012/GambitGym`).

## The plan (6 phases) — Implementation Status

1. **Board and data**: **done**.
2. **Explorer statistics**: **done, except the interactive live Lichess login test**. Real game statistics from the Lichess opening explorer, a rating filter, and a drill opponent that plays the moves people actually choose.
3. **Repertoire**: **done**. A builder where you pick your move at each of your turns and popular opponent replies are added automatically. Includes a gap finder, PGN import/export, and notes per position.
4. **Spaced repetition**: **done**. Spaced repetition with FSRS (`ts-fsrs`): each position → your move becomes a card, with a review queue and a progress heatmap.
5. **Engine**: **done**. Stockfish WASM engine in a web worker. Adds an evaluation bar (hidden during drills), playing on against Stockfish after the book, and a "punish the mistake" mode.
6. **Polish**: **done**. Import your own Lichess/Chess.com games & audit where they left your repertoire, offline support (PWA), mobile layout, cloud deploy readiness, and optional Supabase sync.

The working style is a "swarm". The integrator writes shared types and stub files with fixed signatures. Then 3 agents work in parallel on files that don't overlap. The integrator then runs tests and the build and checks the app in a browser.

## Phase 1 (done, verified in the browser)

- `data/raw/*.tsv` is the Lichess chess-openings dataset (CC0): 3,865 named lines.
- `npm run build:openings` (`scripts/build-openings.ts`) turns it into `src/data/openings.json`. That file is a compact tree of 7,983 positions keyed by EPD, so transpositions merge. It is checked in.
- `src/lib/openings.ts` provides `loadOpenings()` and `buildIndex()`, which give search, `continuations(epd)`, `nameFor(moves)`, `byEpd` and `byId`. It does not replay moves at runtime; loading takes about 30 ms.
- `src/lib/trainer.ts` is the pure drill state machine. Its modes are `line` (play exactly the chosen line) and `explore` (keep going past the line).
- `src/components/DrillBoard.tsx` is the drill screen. It has drag and click-to-move, hints (`H`), restart (`R`) and back (`Esc`).
- `src/components/OpeningBrowser.tsx` and `src/components/browser/*` are the opening browser: search, ECO tabs and families, a preview board with move stepping, and the train controls.
- `src/types.ts` holds the shared types and `src/lib/chess-utils.ts` the helpers (`toEpd`, `formatMoves`). The integrator owns both.

## Phase 2 status (updated after integration)

All three workstreams are done and integrated. 182 tests pass, and the typecheck, lint and build are clean. Verified in the browser:
- The masters statistics table in the opening browser.
- The settings menu.
- An Explore drill past the line: real-game replies, feedback, rare or unplayed-move reasons, hint arrows.
- Lichess source without an account falls back to masters and shows a notice.

**Still open:** step 3 below, the live sign-in test, which the user has to do themselves. The user decided that Disconnect only *forgets* a pasted personal token locally and does not revoke it. OAuth tokens are revoked.

## Phase 2: original brief

### Facts verified by hand (Dec 2026)
- `GET https://explorer.lichess.ovh/masters?fen=…` works **anonymously** and allows browser requests (`access-control-allow-origin: *`).
- `GET https://explorer.lichess.ovh/lichess?…` (the players database, with rating and speed filters) returns **401 without a token**. Lichess has required a token since about March 2026, and the masters endpoint may start requiring one too.
- Lichess OAuth with PKCE is used. The client is unregistered with `client_id=opening-trainer` and requests no scopes. The token is sent only to `lichess.org` and `explorer.lichess.ovh`.
- The explorer writes castling in UCI as king-takes-rook (`e1h1`). The client converts it to `e1g1`.
- Rate limits: one request at a time, and wait 60 s after an HTTP 429.

### Shared contracts (in `src/types.ts`; integrator-owned, do not change casually)
- The `DrillMode` doc comment defines the explore rules past the line, using `minShare`, `minGames` and `maxPlies`.
- `ExplorerSettings`, `MoveStat`, `PositionStats` (whose `source` is `masters`, `lichess` or `book`, plus a `notice`), `LichessAuth`, `RATING_BANDS` and `SPEEDS`.

### Three parallel workstreams (check each one's files to see how far it got)

| Workstream | Files | Expected result |
|---|---|---|
| A. Explorer client | `src/lib/settings.ts`, `src/lib/lichess-auth.ts`, `src/lib/explorer.ts`, `src/lib/idb-cache.ts`, plus `*.test.ts` | Settings saved in the browser with a `useExplorerSettings` hook. PKCE login (`startLogin`, `completeLoginFromUrl`), a pasted token (`setManualToken`), and `logout`. `getPositionStats` falls back lichess → masters → book and explains why in `notice`. It has a request queue, a 60 s cooldown after a 429, and a memory + IndexedDB cache. `usePositionStats(fen, index)`. |
| B. Drill | `src/lib/trainer.ts` (+ tests), `src/components/DrillBoard.tsx` and `.css` | Explore mode past the line is driven by `PositionStats`. The opponent picks by game count among moves with share ≥ `minShare`. Any such move or any book move counts as correct. Feedback reads like "c5: 46% of master games · Black scores 51%". End reasons are shown. Statistics are fetched only past the line. |
| C. Explorer UI | `src/components/explorer/*` (`ExplorerStats`, `ExplorerSettingsMenu`, `format.ts`), `src/components/browser/*`, `OpeningBrowser.*` | A statistics table follows the preview position: games, share, a results bar, and opening names. In the opening browser it replaces "Book continuations". The header settings menu covers the database, ratings, speeds, `minShare`, `minGames`, and Connect/Disconnect Lichess or a pasted token. The mode "Explore book" is renamed "Explore". |

`src/App.tsx` (integrator) already calls `completeLoginFromUrl()` on mount and puts `<ExplorerSettingsMenu authError={…} />` in the header.

**How to tell whether a workstream is unfinished:** the file still starts with `// STUB`, or `npx tsc -b` / `npm test` fails. Finish it to the contract above and keep the exported signatures.

### Remaining Phase 2 steps
1. All of `npx tsc -b`, `npm test`, `npx oxlint` and `npm run build` must pass.
2. Browser check at http://localhost:5173:
   - The opening browser's statistics table shows masters data and updates as you step through the line.
   - The settings menu opens and closes, and the chips can't be left empty.
   - An Explore drill continues past the line, with move feedback and an end reason.
   - The book fallback works: simulate it by blocking the network or making a bad request.
   - No console errors.
   - The phone layout (375 px) works.
3. Test the Lichess players database with the user. **The user must click "Connect Lichess account" and sign in on lichess.org themselves.** An agent must never type passwords or tokens. Then check that rating-filtered statistics load and that Disconnect works.
4. Update `README.md` (data sources, account requirement) and this file.

## Things to keep in mind
- Default colour rule: Black if the name contains "Defense", "Defence" or "Counter"; White otherwise. So Queen's Gambit Declined defaults to White, and the user hasn't decided whether that's right.
- When `nameFor` reaches a move order that no named line follows, it stops at the last named position.
- The preview server config is at `/Users/macke/.claude/launch.json` (name `opening-trainer`) and runs `npm --prefix …` there.
- Licences: the dataset is CC0 and react-chessboard is MIT. Stockfish is GPL-3, which matters in Phase 5 if the app is ever distributed.
