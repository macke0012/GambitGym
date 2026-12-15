import { useMemo, type CSSProperties } from 'react';
import { Chessboard, defaultArrowOptions, type Arrow, type ChessboardOptions } from 'react-chessboard';
import './LandingPage.css';

export type AppSection = 'openings' | 'games' | 'repertoire' | 'review' | 'engine';

export interface LandingPageProps {
  openingCount: number;
  onNavigate: (section: AppSection) => void;
}

const LIGHT_SQUARE: CSSProperties = { backgroundColor: 'var(--sq-light)' };
const DARK_SQUARE: CSSProperties = { backgroundColor: 'var(--sq-dark)' };
const BOARD_STYLE: CSSProperties = { borderRadius: 4, boxShadow: 'var(--shadow)' };
const ARROW_OPTIONS = { ...defaultArrowOptions, opacity: 1 };

// Position after 1. e4 c5 2. Nf3 with arrows showing Black's top player replies (d6, Nc6, e6).
// Arrows are scoreboard black, stronger for the replies played more; the list keys match them.
const DEMO_FEN = 'rnbqkbnr/pp1ppppp/8/2p5/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2';
const DEMO_REPLIES = [
  { san: '2…d6', share: 45, from: 'd7', to: 'd6', strength: 0.88 },
  { san: '2…Nc6', share: 32, from: 'b8', to: 'c6', strength: 0.6 },
  { san: '2…e6', share: 14, from: 'e7', to: 'e6', strength: 0.36 },
] as const;
const DEMO_ARROWS: Arrow[] = DEMO_REPLIES.map((r) => ({
  startSquare: r.from,
  endSquare: r.to,
  color: `rgba(12, 11, 10, ${r.strength})`,
}));

export default function LandingPage({ openingCount, onNavigate }: LandingPageProps) {
  const boardOptions = useMemo<ChessboardOptions>(
    () => ({
      id: 'landing-demo-board',
      position: DEMO_FEN,
      boardOrientation: 'white',
      allowDragging: false,
      allowDrawingArrows: false,
      arrows: DEMO_ARROWS,
      arrowOptions: ARROW_OPTIONS,
      boardStyle: BOARD_STYLE,
      lightSquareStyle: LIGHT_SQUARE,
      darkSquareStyle: DARK_SQUARE,
    }),
    [],
  );

  return (
    <div className="lp">
      <section className="lp-hero">
        <div className="lp-hero-copy">
          <h1>Master openings by repping real variations — not 2-move stubs.</h1>
          <p className="lp-lead">
            Explore {openingCount.toLocaleString()} named openings, inspect your latest <strong>Lichess</strong> and{' '}
            <strong>Chess.com</strong> games, and let real player statistics build deep multi-branch lines for you to
            drill until every reply is automatic.
          </p>
          <div className="lp-cta-row">
            <button type="button" className="primary lp-cta-main" onClick={() => onNavigate('openings')}>
              Browse openings
            </button>
            <button type="button" className="lp-cta-sec" onClick={() => onNavigate('repertoire')}>
              Repertoire builder
            </button>
            <button type="button" className="lp-cta-sec" onClick={() => onNavigate('review')}>
              Daily review (FSRS)
            </button>
            <button type="button" className="lp-cta-sec" onClick={() => onNavigate('games')}>
              Check my last games
            </button>
          </div>
          <p className="lp-tagline cond">Chess opening trainer · Free &amp; local-first</p>
        </div>

        <div className="lp-hero-visual" aria-label="Example Sicilian variation tree">
          <div className="lp-demo-board">
            <Chessboard options={boardOptions} />
          </div>
          <ol className="lp-demo-replies" aria-label="Black's most played replies after 1. e4 c5 2. Nf3">
            {DEMO_REPLIES.map((r) => (
              <li key={r.san}>
                <span className="lp-demo-key" style={{ opacity: r.strength }} aria-hidden />
                <span className="lp-demo-san">{r.san}</span>
                <span className="lp-demo-bar" aria-hidden>
                  <span style={{ width: `${(r.share / DEMO_REPLIES[0].share) * 100}%` }} />
                </span>
                <span className="led">{r.share}%</span>
              </li>
            ))}
          </ol>
          <p className="lp-demo-caption">
            <strong>1. e4 c5 2. Nf3</strong> branches automatically into each of these replies, out to 9+ moves deep.
          </p>
        </div>
      </section>

      <section className="lp-section" aria-labelledby="how-it-works">
        <h2 id="how-it-works">How it works</h2>
        <div className="lp-steps">
          <article className="lp-step">
            <span className="lp-step-num led">1</span>
            <h3>Start from an opening or your own games</h3>
            <p className="muted">
              Search {openingCount.toLocaleString()} ECO lines in <strong>Openings</strong>, or enter your{' '}
              <strong>Lichess</strong> / <strong>Chess.com</strong> username in <strong>My Games</strong> to detect the
              exact openings from your recent matches.
            </p>
          </article>

          <article className="lp-step">
            <span className="lp-step-num led">2</span>
            <h3>Build deep lines from player data</h3>
            <p className="muted">
              Click <strong>Build &amp; rep all variations</strong>. The crawler reads Masters or Lichess player
              statistics (filtered by rating &amp; speed) and extends every common opponent reply 9–13 moves deep.
            </p>
          </article>

          <article className="lp-step">
            <span className="lp-step-num led">3</span>
            <h3>Rep every branch until mastered</h3>
            <p className="muted">
              Play each variation on the board from your side. Clean runs mark a variation mastered; lines with
              mistakes re-queue automatically so you nail them before finishing.
            </p>
          </article>

          <article className="lp-step">
            <span className="lp-step-num led">4</span>
            <h3>Refine with gaps, notes &amp; PGN</h3>
            <p className="muted">
              Use the <strong>Repertoire</strong> builder to find unanswered opponent replies, write per-position notes
              (merged across transpositions), and import or export full PGNs with variations.
            </p>
          </article>
        </div>
      </section>

      <section className="lp-section lp-highlights" aria-label="Highlights">
        <div className="lp-highlight">
          <h3>FSRS Spaced Repetition</h3>
          <p className="muted">
            Every repertoire position becomes a flashcard scheduled by FSRS with a daily review queue and a 12-week
            activity heatmap.
          </p>
        </div>
        <div className="lp-highlight">
          <h3>Stockfish WASM &amp; Punish Mode</h3>
          <p className="muted">
            Continue playing against Stockfish after the opening with a live evaluation bar, or practice spotting and
            avoiding tactical mistakes.
          </p>
        </div>
        <div className="lp-highlight">
          <h3>Lichess, Chess.com &amp; Offline PWA</h3>
          <p className="muted">
            Audit your recent games against your prep, install as an offline PWA, and optionally sync across devices.
          </p>
        </div>
      </section>
    </div>
  );
}
