import type { AppSection } from './LandingPage';
import './AboutPage.css';

export interface AboutPageProps {
  onNavigate: (section: AppSection | 'home') => void;
}

export default function AboutPage({ onNavigate }: AboutPageProps) {
  return (
    <div className="ab">
      <section className="ab-hero">
        <div className="ab-eyebrow">About GambitGym</div>
        <h1>A free, open-source alternative for repping chess openings.</h1>
        <p className="ab-lead">
          I created <strong>GambitGym</strong> because I couldn’t find a nice free alternative to sites like{' '}
          <strong>chessreps.com</strong> — a tool that lets you learn openings by playing through real, deep
          variations from actual player games instead of paying a subscription or stopping after two moves.
        </p>
      </section>

      <div className="ab-grid">
        <article className="ab-card">
          <h2>Vibecoded &amp; Open Source</h2>
          <p className="muted">
            GambitGym is <strong>vibecoded</strong> and completely <strong>open source</strong> on GitHub. It runs 100%
            in your browser with no required backend, no tracking, and no paywalled lines.
          </p>
        </article>

        <article className="ab-card">
          <h2>Feature Requests &amp; PRs Welcome</h2>
          <p className="muted">
            Open to contributions on GitHub! If you have an idea or want a feature added, submit a feature request and
            I’ll take a look at it. Want to add something yourself? Fork the repository and open a pull request (PR).
          </p>
          <p>
            <a
              href="https://github.com/macke0012/GambitGym"
              target="_blank"
              rel="noreferrer"
              style={{ color: 'var(--accent)', fontWeight: 600, textDecoration: 'none' }}
            >
              View &amp; contribute on GitHub ↗
            </a>
          </p>
        </article>

        <article className="ab-card">
          <h2>Open Data &amp; Tech</h2>
          <ul className="ab-list muted">
            <li>
              <strong>Opening book:</strong>{' '}
              <a href="https://github.com/lichess-org/chess-openings" target="_blank" rel="noreferrer">
                Lichess chess-openings
              </a>{' '}
              (CC0, 3,865 named lines)
            </li>
            <li>
              <strong>Game stats &amp; recent games:</strong>{' '}
              <a href="https://lichess.org/api" target="_blank" rel="noreferrer">
                Lichess API
              </a>{' '}
              &amp;{' '}
              <a href="https://www.chess.com/news/view/published-data-api" target="_blank" rel="noreferrer">
                Chess.com Published Data API
              </a>
            </li>
            <li>
              <strong>Stack:</strong> React, TypeScript, Vite, <code>chess.js</code> &amp;{' '}
              <code>react-chessboard</code>
            </li>
          </ul>
        </article>
      </div>

      <div className="ab-actions">
        <button type="button" className="primary" onClick={() => onNavigate('openings')}>
          Browse openings
        </button>
        <button type="button" onClick={() => onNavigate('games')}>
          Check my last games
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
