import { useState, type ReactNode } from 'react';
import type { AppSection } from './LandingPage';
import './AboutPage.css';
import { ArrowRightIcon, ExternalIcon } from './Icons';

export interface AboutPageProps {
  onNavigate: (section: AppSection | 'home') => void;
}

interface FeatureGuideItem {
  id: string;
  section?: AppSection;
  badge: string;
  title: string;
  what: string;
  how: string;
  why: string;
  ctaLabel?: string;
}

const FEATURES: readonly FeatureGuideItem[] = [
  {
    id: 'openings',
    section: 'openings',
    badge: 'Explore',
    title: 'Openings Browser & Explorer',
    what: 'Browse 3,865 ECO-classified lines by family, ECO code, or move order alongside live Masters and Lichess player statistics.',
    how: 'Filter or search an opening, inspect candidate moves, then launch Learn exact line, Explore real-player moves, or Build & rep all variations.',
    why: 'Learn the sidelines real opponents actually reach instead of wasting hours memorizing rare engine lines.',
    ctaLabel: 'Open Openings',
  },
  {
    id: 'repertoire',
    section: 'repertoire',
    badge: 'Build & Drill',
    title: 'Repertoire Builder & Variation Trainer',
    what: 'Organize White and Black lines into EPD-keyed trees where transpositions merge automatically, complete with position notes, gap detection, starter packs, and PGN import/export.',
    how: 'Crawl common branches from player data or add custom moves, then drill every variation sequentially until completed mistake-free.',
    why: 'Real games diverge early; drilling all high-frequency replies turns hesitation into automatic recall.',
    ctaLabel: 'Open Repertoire',
  },
  {
    id: 'review',
    section: 'review',
    badge: 'Retain',
    title: 'Spaced Repetition (FSRS Review)',
    what: 'Converts every repertoire position into an interactive flashcard scheduled by FSRS intervals with a daily due queue and 12-week activity heatmap.',
    how: 'When due cards appear on the Review badge, play the expected move on the board and rate your recall (Again, Hard, Good, or Easy).',
    why: 'Cramming once fades quickly; testing positions right before you forget locks lines into long-term memory.',
    ctaLabel: 'Open Review',
  },
  {
    id: 'engine',
    section: 'engine',
    badge: 'Practice',
    title: 'Engine Lab (Stockfish 19 WASM)',
    what: 'Runs Stockfish 19 Lite locally in a Web Worker with a live evaluation bar, configurable Skill Level (1–20), and Punish the Mistake mode.',
    how: 'Pick a color and strength or jump straight from an opening or game position to play out the resulting middlegame.',
    why: 'Knowing the first 8 moves only pays off if you practice handling the pawn structures and plans afterward.',
    ctaLabel: 'Open Engine',
  },
  {
    id: 'games',
    section: 'games',
    badge: 'Analyze',
    title: 'My Games, Prep Audit & Game Review',
    what: 'Loads recent games from Lichess or Chess.com (or any pasted PGN), audits where prep ended, and runs a local Stockfish MultiPV Game Review with accuracy for both sides, eval chart, corner tier badges (!!, !, ★, ?!, ?, ✕, ??), and concrete tactical explanations.',
    how: 'Load games or paste a PGN, click Review game, step with ←/→ keys to read why mistakes happened (forks, pins, mates, hanging pieces), preview refutations, or click Retry move on board.',
    why: 'Connects study directly to your real results and explains the concrete reason behind each mistake rather than showing a bare label.',
    ctaLabel: 'Open My Games',
  },
  {
    id: 'sync',
    badge: 'Privacy-First',
    title: 'Local-First Storage, Theme & Optional Sync',
    what: 'Keeps repertoires, mastery, FSRS schedules, and cached reviews in localStorage / IndexedDB, with 1-click JSON backups, a Dark/Light header toggle, and optional email or Google cloud sync.',
    how: 'Start training immediately without signing up, export a JSON backup anytime, or open Save / Sync in the header to merge progress across devices.',
    why: 'Zero forced logins, zero tracking, and zero paywalls — your chess notes and training data remain yours.',
  },
];

const SECTION_IDS = ['features', 'privacy', 'story'] as const;
type AboutAccordionId = (typeof SECTION_IDS)[number];

interface ExpandableSectionProps {
  id: AboutAccordionId;
  badge: string;
  title: string;
  summary: string;
  open: boolean;
  onToggle: (id: AboutAccordionId) => void;
  children: ReactNode;
}

function ExpandableSection({
  id,
  badge,
  title,
  summary,
  open,
  onToggle,
  children,
}: ExpandableSectionProps) {
  const panelId = `ab-panel-${id}`;
  const headingId = `ab-heading-${id}`;
  return (
    <section className={`ab-acc ${open ? 'is-open' : ''}`} aria-labelledby={headingId}>
      <button
        type="button"
        id={headingId}
        className="ab-acc-trigger"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => onToggle(id)}
      >
        <div className="ab-acc-head">
          <div className="ab-acc-title-row">
            <span className="ab-badge">{badge}</span>
            <h2>{title}</h2>
          </div>
          <p className="muted ab-acc-summary">{summary}</p>
        </div>
        <span className="ab-acc-chevron" aria-hidden="true">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
            <path d="M6 9l6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </span>
      </button>

      <div id={panelId} className="ab-acc-collapse" aria-hidden={!open}>
        <div className="ab-acc-inner">{children}</div>
      </div>
    </section>
  );
}

export default function AboutPage({ onNavigate }: AboutPageProps) {
  const [openSections, setOpenSections] = useState<Set<AboutAccordionId>>(() => new Set());

  const allOpen = SECTION_IDS.every((id) => openSections.has(id));

  function toggleSection(id: AboutAccordionId) {
    setOpenSections((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    setOpenSections(allOpen ? new Set() : new Set(SECTION_IDS));
  }

  return (
    <div className="ab">
      <section className="ab-hero">
        <h1>A free, open-source alternative for repping chess openings.</h1>
        <p className="ab-lead">
          I created <strong>GambitGym</strong> because I couldn’t find a nice free alternative to sites like{' '}
          <strong>chessreps.com</strong> — a tool that lets you learn openings by playing through real, deep
          variations from actual player games instead of paying a subscription or stopping after two moves.
        </p>
      </section>

      <div className="ab-controls">
        <span className="muted">Select any section below to expand details</span>
        <button type="button" onClick={toggleAll}>
          {allOpen ? 'Collapse all' : 'Expand all'}
        </button>
      </div>

      <div className="ab-accordion-stack">
        <ExpandableSection
          id="features"
          badge="6 Tools"
          title="Features, how to use them & why they’re here"
          summary="Openings Browser, Repertoire Builder, FSRS Spaced Repetition, Stockfish Lab, My Games & Game Review, and Local-First Sync."
          open={openSections.has('features')}
          onToggle={toggleSection}
        >
          <div className="ab-guide-grid">
            {FEATURES.map((item) => (
              <article key={item.id} className="ab-feature-card">
                <div className="ab-feature-top">
                  <h3>{item.title}</h3>
                  <span className="ab-badge">{item.badge}</span>
                </div>

                <dl className="ab-dl">
                  <div>
                    <dt>What it does</dt>
                    <dd className="muted">{item.what}</dd>
                  </div>
                  <div>
                    <dt>How to use it</dt>
                    <dd className="muted">{item.how}</dd>
                  </div>
                  <div>
                    <dt>Why it’s there</dt>
                    <dd className="muted">{item.why}</dd>
                  </div>
                </dl>

                {item.section && item.ctaLabel && (
                  <button
                    type="button"
                    className="ab-feature-cta"
                    onClick={() => onNavigate(item.section!)}
                    tabIndex={openSections.has('features') ? 0 : -1}
                  >
                    {item.ctaLabel} <ArrowRightIcon />
                  </button>
                )}
              </article>
            ))}
          </div>
        </ExpandableSection>

        <ExpandableSection
          id="privacy"
          badge="No PII"
          title="Privacy: what’s collected & what isn’t"
          summary="Lightweight anonymous opening/feature counters only — zero names, emails, IP tracking, cookies, or uploaded games."
          open={openSections.has('privacy')}
          onToggle={toggleSection}
        >
          <div className="ab-privacy-grid">
            <article className="ab-privacy-card is-yes">
              <h3>What is collected (anonymous)</h3>
              <ul className="ab-list muted">
                <li>
                  <strong>Anonymous session UUID:</strong> a random browser-generated ID in <code>localStorage</code> to
                  count unique daily/weekly users without cookies.
                </li>
                <li>
                  <strong>Opening &amp; feature counts:</strong> which openings are practiced (ECO code, name,
                  White/Black, drill mode) and aggregate feature counters (such as Game Reviews run or SRS visits).
                </li>
                <li>
                  <strong>Optional cloud sync (opt-in only):</strong> if you choose to create an account via{' '}
                  <strong>Save / Sync</strong>, your studies, FSRS cards, and settings are stored privately for
                  cross-device sync.
                </li>
              </ul>
            </article>

            <article className="ab-privacy-card is-no">
              <h3>What is not collected</h3>
              <ul className="ab-list muted">
                <li>
                  <strong>No personal identity in analytics:</strong> no names, IP addresses, emails, or Lichess /
                  Chess.com usernames are attached to usage stats.
                </li>
                <li>
                  <strong>No cookies, ads, or third-party trackers:</strong> no Google Analytics, no ad networks, no
                  cross-site pixels, and no browser fingerprinting.
                </li>
                <li>
                  <strong>No uploaded games or PGNs:</strong> recent games, PGNs, and Stockfish Game Reviews run 100%
                  locally in your browser and stay on your device.
                </li>
              </ul>
            </article>
          </div>
        </ExpandableSection>

        <ExpandableSection
          id="story"
          badge="Open Source"
          title="Vibecoded story, contributions & open tech stack"
          summary="Built by a studying software developer, open to GitHub PRs and feature requests, powered by CC0 openings & Stockfish 19 WASM."
          open={openSections.has('story')}
          onToggle={toggleSection}
        >
          <div className="ab-grid">
            <article className="ab-card">
              <h3>Vibecoded &amp; Open Source</h3>
              <p className="muted">
                Created by a studying software developer — GambitGym is <strong>vibecoded</strong> and completely{' '}
                <strong>open source</strong> on GitHub. Honestly, I only made this with AI because I couldn’t care
                enough to spend days building it all by hand. Still, everything runs smoothly in your browser with
                offline PWA caching and zero paywalled lines.
              </p>
            </article>

            <article className="ab-card">
              <h3>Feature Requests &amp; PRs Welcome</h3>
              <p className="muted">
                Open to contributions on GitHub! If you have an idea or want a feature added, submit a feature request
                and I’ll take a look at it. Want to add something yourself? Fork the repository and open a pull request
                (PR).
              </p>
              <p>
                <a
                  href="https://github.com/macke0012/GambitGym"
                  target="_blank"
                  rel="noreferrer"
                  className="ab-gh-link"
                  tabIndex={openSections.has('story') ? 0 : -1}
                >
                  View &amp; contribute on GitHub <ExternalIcon />
                </a>
              </p>
            </article>

            <article className="ab-card">
              <h3>Open Data &amp; Tech</h3>
              <ul className="ab-list muted">
                <li>
                  <strong>Opening book:</strong>{' '}
                  <a
                    href="https://github.com/lichess-org/chess-openings"
                    target="_blank"
                    rel="noreferrer"
                    tabIndex={openSections.has('story') ? 0 : -1}
                  >
                    Lichess chess-openings
                  </a>{' '}
                  (CC0, 3,865 named lines)
                </li>
                <li>
                  <strong>Game stats &amp; recent games:</strong>{' '}
                  <a
                    href="https://lichess.org/api"
                    target="_blank"
                    rel="noreferrer"
                    tabIndex={openSections.has('story') ? 0 : -1}
                  >
                    Lichess API
                  </a>{' '}
                  &amp;{' '}
                  <a
                    href="https://www.chess.com/news/view/published-data-api"
                    target="_blank"
                    rel="noreferrer"
                    tabIndex={openSections.has('story') ? 0 : -1}
                  >
                    Chess.com Published Data API
                  </a>
                </li>
                <li>
                  <strong>Stack:</strong> React, TypeScript, Vite, <code>chess.js</code>,{' '}
                  <code>react-chessboard</code>, <code>ts-fsrs</code> &amp; Stockfish 19 WASM
                </li>
              </ul>
            </article>
          </div>
        </ExpandableSection>
      </div>

      <div className="ab-actions">
        <button type="button" className="primary" onClick={() => onNavigate('openings')}>
          Browse openings
        </button>
        <button type="button" onClick={() => onNavigate('games')}>
          Check &amp; review my games
        </button>
        <button type="button" onClick={() => onNavigate('repertoire')}>
          Open repertoire builder
        </button>
        <button type="button" onClick={() => onNavigate('home')}>
          Back to Home
        </button>
      </div>
    </div>
  );
}
