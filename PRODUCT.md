# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

Installable offline PWA (`vite-plugin-pwa`); desktop and phone browsers are both first-class targets.

## Users

**Primary: improving online players**, roughly 1000–1900 on Lichess or Chess.com, mostly playing rapid and blitz. They keep getting surprised or lost in the opening and want lines that hold up against the replies real opponents at their level actually play, not engine-perfect theory they'll never meet.

Their jobs, none ranked above the others:

- **Find and pick openings**: browse named lines, see what players at their rating actually play.
- **Build a repertoire**: grow deep White and Black trees from real player data, fill gaps, keep notes.
- **Rep variations until automatic**: play every branch from their side until replies need no thought.
- **Keep it in memory**: clear a daily spaced-repetition queue.
- **Learn from their own games**: load recent games, see where prep ended or where they blundered and why, then patch the repertoire.
- **Play on past the book**: practise the resulting positions against Stockfish.

## Product Purpose

GambitGym is a free, open-source chess opening trainer: a toolkit for learning openings by playing real, deep variations built from actual player games, instead of paying a subscription or stopping two moves in. It exists because its maker couldn't find a good free alternative to paid trainers such as chessreps.com.

**Success over the next year:** GambitGym becomes a go-to free opening tool that a real community uses in place of paid trainers. Unique visitors, returning users and practised openings grow; these are tracked anonymously in the Admin dashboard (`/#admin`).

## Positioning

- **Lines come from what real opponents play.** The repertoire crawler reads Masters or Lichess player statistics, filtered by rating and time control, and extends every common opponent reply roughly 9–13 moves deep. Curated courses and fixed books can't claim lines tuned to the user's own rating and speed.
- **Study connects to the user's own games.** Recent Lichess / Chess.com games (or any PGN) are audited against the repertoire, and a full Game Review explains each mistake in concrete chess terms: forks, pins, hanging pieces, missed mates.
- **Free, open, private.** No paywall, no account needed, everything runs in the browser (including Stockfish), and the source is public and open to pull requests.
- **A toolkit, not a funnel.** Browse, build, drill, review, game analysis and engine play are equal tools that hand off to each other. No single path is forced.

## Operating Context

- **Both desktop and phone matter equally.** Building repertoires and reviewing games tend to be sit-down desktop sessions with keyboard and mouse. Daily reps and reviews also happen in short phone sessions, often through the installed PWA and possibly offline.
- Players arrive from **Lichess and Chess.com**. They type a username to pull recent games, may connect a Lichess account (OAuth PKCE or pasted token) for rating-filtered player stats, and move lines in and out as **PGN with variations**.
- Training happens between online games and as a daily habit, driven by the due-card badge on **Review**.
- Keyboard users rely on the existing shortcuts: `H` hint, `R` restart, `Esc` exit in drills; `←` `→` `Home` `End` in Game Review.
- Moves can be made by drag or click-to-move; both must keep working on touch.

## Capabilities and Constraints

**Sections (main nav):** Home, Openings, Repertoire, Review, Engine, My Games, About; Admin appears only for verified admins.

**Capabilities**
- **Openings**: 3,865 ECO-named lines (7,983 positions, transpositions merged) searchable by ECO code, family or moves, with live Masters / Lichess explorer stats. Launch *Learn exact line*, *Explore real-player continuations* or *Build & rep all variations*.
- **Repertoire**: position-keyed White/Black trees, player-data branch crawling, per-position notes, gap finder, starter repertoire templates, PGN import/export, visual move tree. The sequential variation drill re-queues lines with mistakes until they're done clean ("mastered").
- **Review**: FSRS spaced repetition. Every repertoire position is a card (`Again` / `Hard` / `Good` / `Easy`), with a daily due queue and a 12-week activity heatmap.
- **Engine**: Stockfish 19 Lite WASM in a Web Worker, with an eval bar, *Play vs Stockfish* (Skill 1–20) and *Punish the Mistake* mode.
- **My Games**: last 20 Lichess or Chess.com games or a pasted PGN; prep audit (where prep ended, opponent novelties, one-click add missing replies). Full Game Review covers accuracy per side, an eval graph, move-quality tiers (book, brilliant `!!`, great `!`, best `★`, excellent, good, inaccuracy `?!`, mistake `?`, miss `✕`, blunder `??`), concrete tactical explanations, line previews and *Retry move on board*.
- **Accounts (optional)**: email or Google sign-in via Supabase, used only to sync studies, FSRS cards and settings across devices. JSON backup export/import always works without an account.
- **Announcements**: admin-composed welcome modals, dismissible and remembered per browser.

**Constraints**
- 100% static client-side SPA (React, TypeScript, Vite). There is no backend beyond optional Supabase sync, announcements and anonymous event inserts.
- A strict production CSP limits network calls to `explorer.lichess.ovh`, `lichess.org`, `api.chess.com` and `*.supabase.co`, and allows `wasm-unsafe-eval` for Stockfish. New external services need a CSP change.
- The Lichess explorer is rate-limited, so requests are queued with a `lichess → masters → book` fallback and cached in memory and IndexedDB.
- Offline: the app, opening book and Stockfish WASM are precached.
- Licenses: opening book is Lichess `chess-openings` (CC0); `react-chessboard` and `ts-fsrs` are MIT; Stockfish is GPL-3. Keep the attributions on the About page.

**Terminology**
- *Line / variation*: a move sequence. *Rep* (verb): play a line from your side until it's automatic. *Mastered*: a variation completed without mistakes.
- *Repertoire*: the user's White and Black trees. *Due cards*: FSRS positions scheduled for today.
- *Book*: the named-opening dataset. *Explorer stats*: Masters / Lichess move frequencies.

**Undecided**
- No measured split of desktop vs. phone usage yet; both are treated as equal until data says otherwise.

## Brand Commitments

- **Name and mark:** *GambitGym*, with the ♞ knight mark (`public/favicon.svg`, header title). Fixed.
- **Free, no paywalls:** every feature and every line stays free; no premium tier.
- **No account, private by default:** everything works without signing up, and data stays local (`localStorage` / IndexedDB) unless the user opts into sync. The About page's privacy promise is binding:
  - analytics are anonymous only (random browser-local ID, opening/feature counts);
  - no names, emails, IPs or chess usernames in analytics;
  - no cookies, ads, third-party trackers or fingerprinting;
  - games, PGNs and Game Reviews are processed locally and never uploaded.
- **Open, vibecoded story:** say openly that GambitGym is AI-built ("vibecoded"), open source at https://github.com/macke0012/GambitGym, and welcomes feature requests and PRs.
- **Voice: candid, plain chess talk.** Talk player to player: honest, direct and unpretentious. First person is fine for the maker's story on About. Technical names (FSRS, EPD, MultiPV, WASM) appear only after a plain-words description, e.g. "spaced repetition (FSRS)". The current landing page copy predates this decision and leans technical.

## Evidence on Hand

- **Real data:** 3,865 named opening lines and 7,983 positions (`src/data/openings.json`, built from `data/raw/*.tsv`); starter repertoire templates (`src/lib/starter-repertoires.ts`).
- **Live product:** https://gambitgym.sicarius.se (custom domain) and https://gambitgym-green.vercel.app.
- **Usage data:** anonymous visitor, practised-opening and feature counts exist in the Admin dashboard. No figures are recorded here; don't quote user numbers unless they come from that dashboard.
- **Demo content:** the landing demo shows 1. e4 c5 2. Nf3 with the top replies 2...d6 / 2...Nc6 / 2...e6 (`src/components/LandingPage.tsx`).
- **Absent, do not fabricate:** testimonials, user quotes, ratings gained, press, partner logos, user counts, or comparisons claiming specific competitor prices or features.

## Product Principles

1. **Real opponents over perfect theory.** Lines, stats and examples reflect what players at the user's level actually play, deep enough to matter in a real game.
2. **Every tool stands alone and hands off.** No forced funnel: each section is useful on its own and links straight into the others (opening → build → drill → review → game → engine).
3. **Free, private, instant.** The first rep is one click from arrival, with no sign-up, no paywall and no tracking. An account only ever adds sync.
4. **Explain why, in chess words.** Show the concrete reason (the fork, the pinned piece, the reply 45% of opponents play) rather than a bare label or an algorithm name.
5. **Train wherever you are.** Desktop study sessions and short phone reps are both first-class, including offline.

## Accessibility & Inclusion

- **Target: WCAG 2.2 AA**, covering contrast, full keyboard operation, visible focus and respecting `prefers-reduced-motion`.
- **Colorblind-safe chess signals:** board arrows, eval bar and graph, and move-quality tiers never rely on red/green alone. Pair color with symbols (`!!`, `?`, `??`), labels or position.
- **Input parity:** moves work by drag, click-to-move and touch, and the documented keyboard shortcuts keep working.
