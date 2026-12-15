# GambitGym (Opening Trainer)

Learn chess openings by playing real variations against the computer — a free, open-source alternative to chessreps.com.

GitHub: https://github.com/macke0012/GambitGym

## Run locally

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # unit & smoke tests (vitest)
npm run test:e2e   # Playwright end-to-end tests against production preview
npm run verify     # full pipeline: typecheck + lint + unit + build + Playwright E2E
npx oxlint         # lint
npm run build      # production build into dist/
```

## Features

- **Landing page** (`src/components/LandingPage.tsx`): explains the workflow with quick entry points into Openings, My Games, and Repertoire.
- **Opening Browser** (`src/components/OpeningBrowser.tsx`, `src/components/browser/`): search 3,865 ECO-indexed lines (`src/data/openings.json`), browse by ECO volume and family, preview lines with live Explorer stats, and launch *Learn the line*, *Explore*, or *Build & rep all variations*.
- **Spaced Repetition (FSRS)** (`src/lib/srs.ts`, `src/components/review/ReviewView.tsx`): schedules each `position → your move` card with `ts-fsrs`, provides a daily due-cards queue, interval previews, and a 12-week activity heatmap.
- **Stockfish WASM Engine** (`src/lib/engine.ts`, `src/components/engine/`): runs Stockfish 19 Lite WASM in a Web Worker for an evaluation bar, **Play vs Stockfish** (Skill Level 1–20), and **Punish the Mistake** mode.
- **My Games, Prep Audit & Full Game Review** (`src/lib/recent-games.ts`, `src/lib/game-audit.ts`, `src/lib/game-review.ts`, `src/components/games/`): load your latest games from Lichess or Chess.com (or paste any PGN), run a full Stockfish MultiPV **Game Review** with Win% move tiers (`Brilliant`, `Great`, `Best`, `Inaccuracy`, `Mistake`, `Miss`, `Blunder`), accuracy scores, interactive eval chart, concrete tactical explanations (*why* each mistake failed), board line previews, and one-click move retries — plus repertoire prep auditing.
- **Offline PWA**: `vite-plugin-pwa` caches the app, opening book, and Stockfish WASM for offline play.
- **Repertoire Builder & Variation Trainer** (`src/lib/repertoire.ts`, `src/lib/repertoire-builder.ts`, `src/components/repertoire/`):
  - Build EPD-keyed repertoires (transpositions merge automatically), add per-position notes, find unanswered gaps, and import/export PGN with variations.
  - Crawl real player statistics (Masters or Lichess players) depth-first to generate 18+ ply mainlines and common variations.
  - Drill every variation in sequence; lines with mistakes re-queue automatically until mastered.
- **Explorer stats**: `src/lib/explorer.ts` fetches from `explorer.lichess.ovh` (`masters` anonymously, `lichess` players with optional OAuth PKCE or pasted token), with `lichess → masters → book` fallback, request queuing, and memory + IndexedDB caching.
- **Local persistence & optional cloud accounts** (`src/lib/study-progress.ts`, `src/lib/cloud-sync.ts`, `src/components/account/AccountMenu.tsx`):
  - Studies, notes, and variation mastery progress are always saved locally in `localStorage`, with one-click JSON backup export/import.
  - To enable optional email or Google OAuth account creation and cross-device cloud sync, run `supabase/schema.sql` in a Supabase project and set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`. Add your app URL (e.g. `https://gambitgym-green.vercel.app`) to Supabase **Authentication → URL Configuration → Redirect URLs** (and optionally enable **Google** under **Authentication → Sign In / Providers** or paste `supabase/templates/confirm-signup.html` into **Email Templates → Confirm sign up**).

## Deploy & CI/CD Pipeline

This app is a 100% static client-side SPA (`dist/`) with no backend or server secrets required. Lichess OAuth PKCE uses the current browser origin automatically on any `https://` host.

- **Vercel & GitHub Actions**:
  - [`.github/workflows/ci.yml`](.github/workflows/ci.yml) runs `tsc -b`, `oxlint`, Vitest, `npm run build`, and Playwright E2E tests on every push and pull request to `main`.
  - [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) runs the full verification gate and deploys prebuilt artifacts to Vercel (`vercel build --prod` → `vercel deploy --prebuilt --prod --skip-domain` → `vercel promote`). Add `VERCEL_TOKEN` in your GitHub repository **Settings → Secrets and variables → Actions** to enable automatic production releases on push.
  - `vercel.json` is included for SPA rewrites and immutable asset caching.
- **Cloudflare Pages / Netlify**: `public/_redirects` and `public/_headers` are included (`npm run build`, output directory `dist`).
- **Subpath hosting (e.g. GitHub Pages)**: set `VITE_BASE=/your-repo/` before building:

```bash
VITE_BASE=/chess-opening-trainer/ npm run build
```

## License & Contributing

Vibecoded and open source — feature requests and pull requests are welcome at [github.com/macke0012/GambitGym](https://github.com/macke0012/GambitGym).
Note: the Lichess `chess-openings` dataset is CC0, `react-chessboard` is MIT, and `Stockfish` is GPL-3.
