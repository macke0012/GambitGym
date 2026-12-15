# Handoff: GambitGym (Opening Trainer)

Read this before touching anything. It summarizes the current architecture, what has been implemented and deployed, and any remaining operational setup.

**Project folder:** `/Users/macke/chess-opening-trainer`
**GitHub remote:** `git@github.com:macke0012/GambitGym.git` (`https://github.com/macke0012/GambitGym`)
**Production URLs:** `https://gambitgym.sicarius.se` (custom domain) & `https://gambitgym-green.vercel.app` (Vercel alias)
**Supabase project ref:** `xozagqhynuyroypfxphd` (`https://xozagqhynuyroypfxphd.supabase.co`)

## Quick commands

```bash
cd /Users/macke/chess-opening-trainer
npm install
npm run dev          # http://localhost:5173
npm test             # Vitest unit & smoke tests (36 files, 298 tests)
npm run test:e2e     # Playwright E2E against production preview (6 tests)
npx tsc -b           # TypeScript typecheck
npx oxlint           # Linter (0 warnings, 0 errors)
npm run build        # Production build + PWA service worker into dist/
npm run verify       # Full CI gate: tsc -b && oxlint && vitest run src && npm run build && playwright test
```

---

## What Has Been Done

All 6 planned phases plus full Game Review, UI overhaul, Admin & Broadcast Modals, Security hardening, and CI/CD are implemented, verified, and deployed on `main` (head before this doc update: `1fc713e`).

### 1. Opening Book, Explorer & Drill Engine
- **Book dataset (`data/raw/*.tsv` → `src/data/openings.json`)**: 3,865 ECO-named lines (`CC0`, `scripts/build-openings.ts`), 7,983 EPD-keyed positions merging transpositions.
- **Openings Browser (`src/components/OpeningBrowser.tsx`, `src/components/browser/*`)**: search by ECO/family/moves, preview board, and launch `Learn exact line`, `Explore real-player continuations`, or `Build & rep all variations`.
- **Explorer client (`src/lib/explorer.ts`, `src/lib/lichess-auth.ts`, `src/lib/settings.ts`, `src/lib/idb-cache.ts`)**: Masters (`explorer.lichess.ovh/masters`) + Lichess players (OAuth PKCE / manual token), queued requests, `lichess → masters → book` fallback, IndexedDB cache.
- **Drill state machine (`src/lib/trainer.ts`, `src/components/DrillBoard.tsx`)**: drag & click-to-move, hints (`H`), restart (`R`), exit (`Esc`), weighted opponent replies past the book.

### 2. Repertoire Builder, Starter Packs, PGN & FSRS Spaced Repetition
- **Repertoire Builder (`src/lib/repertoire.ts`, `src/lib/repertoire-builder.ts`, `src/lib/repertoire-pgn.ts`, `src/lib/starter-repertoires.ts`)**:
  - EPD-keyed White/Black trees, automatic player-data depth-first branch crawling, position notes, gap finder, PGN import/export with variations, starter repertoire templates (`StarterTemplatesModal.tsx`).
  - Sequential variation drill (`VariationSession.tsx`, `RepertoireTrainer.tsx`) that re-queues lines with mistakes until completed cleanly, plus visual `MoveTree.tsx`.
- **FSRS Spaced Repetition (`src/lib/srs.ts`, `src/components/review/ReviewView.tsx`)**: `ts-fsrs` scheduling (`Again`/`Hard`/`Good`/`Easy`), due-card badge in header, 12-week review heatmap, and explanation copy.

### 3. Stockfish 19 WASM Engine & Chess.com-style Game Review (`My Games`)
- **Stockfish Worker (`src/lib/engine.ts`)**: Lazy queued Web Worker running `public/stockfish/stockfish-19-lite-single.js`, supporting `Skill Level`, `MultiPV` (`topLines`), `evalWinPercent`, `formatEval`, and `useEngineEval`.
- **Engine Lab (`src/components/engine/EnginePlayView.tsx`, `EvalBar.tsx`)**: live evaluation bar, Play vs Stockfish (Skill 1–20), and Punish the Mistake mode.
- **Recent Games & Prep Audit (`src/lib/recent-games.ts`, `src/lib/game-audit.ts`, `src/lib/prep-report.ts`, `src/components/games/PrepReportPanel.tsx`, `GameAuditCard.tsx`)**: loads last 20 Lichess or Chess.com games, audits prep deviations/opponent novelties across games, and adds missing replies in 1 click.
- **Full Game Review (`src/lib/game-review.ts`, `src/components/games/GameReviewPanel.tsx`, `EvalGraph.tsx`, `RecentGamesView.tsx`)**:
  - Supports fetched Lichess/Chess.com games and any pasted PGN (`parsePgnGame`).
  - Runs book detection + queued Stockfish MultiPV 2 scan (`depth 10` fast / `depth 14` deep / single-move `depth 16` via `deepenReviewedMove`), cached in IndexedDB.
  - Classifies moves into `book`, `brilliant` (`!!` sound sacrifices), `great` (`!` only move via MultiPV gap), `best` (`★`), `excellent`, `good`, `inaccuracy` (`?!`), `mistake` (`?`), `miss` (`✕`), and `blunder` (`??`), with White/Black CAPS-style accuracy rings.
  - Deterministic `chess.js` explanation engine detects forks (naming attacked pieces/squares), pins/skewers, hanging pieces, mate threats/missed mates, and material swings, with board destination square corner badges, best-move green arrows, inline line previews, **Retry move on board**, and `←`/`→`/`Home`/`End` keyboard navigation.

### 4. UI Overhaul, Theme System, About & Landing Pages
- **Midnight Grandmaster theme (`src/index.css`, `src/lib/theme.ts`, `src/main.tsx`)**: obsidian `#0c0f16` dark default with brass gold `#e5a93c` accents and slate tournament squares (`#cfd8e3` / `#4f637d`), plus a 1-click header Dark/Light toggle (`localStorage` persisted) and sticky blurred header (`src/App.css`).
- **Custom branding (`public/favicon.svg`, `index.html`, `vite.config.ts`)**: gold chess knight on obsidian badge (`theme_color: #0c0f16`), PWA offline precache (`vite-plugin-pwa`).
- **Landing & About (`src/components/LandingPage.tsx`, `src/components/AboutPage.tsx`)**:
  - Landing page explaining the workflow with live board demo.
  - About page refactored into smooth animated expandable accordion sections (`Features, how to use them & why they’re here`, `Privacy: what’s collected & what isn’t`, `Vibecoded story, contributions & open tech stack`) with an `Expand all / Collapse all` toggle.

### 5. Optional Cloud Sync, Google OAuth & Admin / Anonymous Stats
- **Local-first + Supabase sync (`src/lib/cloud-sync.ts`, `src/components/account/AccountMenu.tsx`)**:
  - Works completely without sign-in; `localStorage` + JSON export/import.
  - Optional email/password and **Google OAuth** (`fetchEnabledOAuthProviders` checks `/auth/v1/settings`, auto-exposing **Continue with Google** when enabled). `completeCloudAuthFromUrl()` handles `#access_token` confirmation & OAuth callbacks cleanly.
  - Branded confirmation email HTML lives in `supabase/templates/confirm-signup.html` (currently `mailer_autoconfirm = true` on Supabase Free plan since custom email bodies require custom SMTP or Pro).
- **Anonymous stats & Broadcast Welcome Modals (`src/lib/analytics.ts`, `src/lib/admin.ts`, `src/components/AnnouncementModal.tsx`, `src/components/admin/AdminView.tsx`)**:
  - **Zero PII analytics**: generates a random browser-local `visitor_id` UUID (`opening-trainer.anon-id.v1`) and records anonymous `visit`, `opening_practice` (ECO, name, color, mode), and `feature_used` events (auto-disabled when `navigator.webdriver === true` so Playwright runs don't pollute stats).
  - **Entry Welcome Modal**: fetches active `public.announcements` on entry; shows a dismissible centered modal (`localStorage` remembers dismissed IDs).
  - **Admin Dashboard (`/#admin` + `Admin` header link when verified via `is_admin()`)**: displays unique anonymous visitors (today/7d/30d/total), daily activity chart, most practiced openings leaderboard, color split, feature breakdown, aggregate synced counts, and a live modal announcement composer/manager.

### 6. Database Schema, Security & CI/CD
- **Supabase Postgres (`supabase/schema.sql`)**:
  - Applied migrations on `xozagqhynuyroypfxphd`: `user_sync` (per-user RLS), `admins` + `is_admin()` (`SECURITY INVOKER`), `announcements` (split `anon` active-only read & `authenticated` admin/active policies), `app_events` (insert-only for `anon`/`authenticated`, admin-only read via `get_admin_stats(days)` `SECURITY DEFINER` checking `is_admin()`), `rls_auto_enable()` execute revoked from `anon`/`authenticated`.
- **Security headers (`vercel.json`)**: strict Content-Security-Policy (`connect-src 'self' https://explorer.lichess.ovh https://lichess.org https://api.chess.com https://*.supabase.co`, `'wasm-unsafe-eval'`), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`.
- **CI/CD (`.github/workflows/ci.yml`, `.github/workflows/deploy.yml`, `e2e/app.spec.ts`)**: GitHub Actions runs typecheck, `oxlint`, Vitest (30s timeout on the 3,865-line replay & 3,000-RNG tests), Vite + PWA build, and Playwright E2E; `deploy.yml` handles prebuilt Vercel releases when `VERCEL_TOKEN` is configured.

---

## Operational Notes / Manual Checklist

1. **Bootstrap Admin User**: `public.admins` requires inserting your `auth.users` UUID once in Supabase SQL Editor (`/#admin` displays the exact copy-paste `insert into public.admins` snippet when you're signed in).
2. **Custom Domain Auth URLs (`https://gambitgym.sicarius.se`)**: ensure `https://gambitgym.sicarius.se` and `https://gambitgym.sicarius.se/**` are in **Supabase → Authentication → URL Configuration** (`Site URL` + `Redirect URLs`) and `https://gambitgym.sicarius.se` is in **Google Cloud Console → Authorized JavaScript origins** so OAuth redirects stay on the custom domain.
3. **GitHub Actions Auto-Deploy**: `.github/workflows/deploy.yml` expects `VERCEL_TOKEN` in GitHub Repository Secrets if you want automatic deploys on push (otherwise `vercel deploy --prod --yes` deploys directly from CLI).
4. **Live Lichess Explorer Interactive Test**: still requires a human user with a Lichess account clicking **Connect Lichess account** to test rating-filtered player stats against a personal session.
5. **Licenses**: Lichess `chess-openings` is CC0, `react-chessboard` is MIT, `ts-fsrs` is MIT, and `Stockfish` WASM is GPL-3.
