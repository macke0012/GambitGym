import { useCallback, useEffect, useState } from 'react';
import type { Color, DrillConfig, Opening, OpeningIndex } from './types';
import { loadOpenings } from './lib/openings';
import { completeLoginFromUrl } from './lib/lichess-auth';
import { completeCloudAuthFromUrl, isCloudConfigured, loadCloudSession, scheduleCloudSync, syncWithCloud } from './lib/cloud-sync';
import { loadRepertoires, subscribeRepertoires } from './lib/repertoire';
import { subscribeStudyProgress } from './lib/study-progress';
import { getDueCards, loadSrsCards, subscribeSrs, syncCardsFromRepertoires } from './lib/srs';
import LandingPage from './components/LandingPage';
import AboutPage from './components/AboutPage';
import OpeningBrowser from './components/OpeningBrowser';
import RecentGamesView from './components/games/RecentGamesView';
import DrillBoard from './components/DrillBoard';
import ExplorerSettingsMenu from './components/explorer/ExplorerSettingsMenu';
import AccountMenu from './components/account/AccountMenu';
import RepertoireView from './components/repertoire/RepertoireView';
import VariationSession from './components/repertoire/VariationSession';
import ReviewView from './components/review/ReviewView';
import EnginePlayView from './components/engine/EnginePlayView';
import './App.css';

type View = 'home' | 'openings' | 'repertoire' | 'review' | 'engine' | 'games' | 'about';

export default function App() {
  const [index, setIndex] = useState<OpeningIndex | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [cloudBanner, setCloudBanner] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [view, setView] = useState<View>('home');
  const [drill, setDrill] = useState<DrillConfig | null>(null);
  const [repSession, setRepSession] = useState<{ opening: Opening; color: Color } | null>(null);
  const [initialRepId, setInitialRepId] = useState<string | undefined>(undefined);
  const [engineSeed, setEngineSeed] = useState<{ moves: string[]; color: Color; key: number } | null>(null);
  const [dueCount, setDueCount] = useState<number>(() => getDueCards(loadSrsCards()).length);

  useEffect(() => {
    loadOpenings().then(setIndex, (e: unknown) => setError(String(e)));
    // Finishes a "Connect Lichess" round trip if the URL carries the OAuth callback.
    completeLoginFromUrl().catch((e: unknown) =>
      setAuthError(e instanceof Error ? e.message : String(e)),
    );
    // Optional cloud sync: complete email confirmation redirect if present, or pull latest on load.
    completeCloudAuthFromUrl().then(
      (res) => {
        if (res.status === 'signed-in') {
          setCloudBanner({
            kind: 'ok',
            text: res.email
              ? `Email confirmed — signed in as ${res.email} and synced.`
              : 'Email confirmed — signed in and synced.',
          });
        } else if (isCloudConfigured() && loadCloudSession()) {
          syncWithCloud().catch(() => {});
        }
      },
      (e: unknown) => {
        setCloudBanner({
          kind: 'err',
          text: e instanceof Error ? e.message : String(e),
        });
      },
    );
    let disposed = false;
    const refreshDue = () => {
      const synced = syncCardsFromRepertoires(loadRepertoires());
      if (!disposed) setDueCount(getDueCards(synced).length);
    };
    const unsubRep = subscribeRepertoires(() => {
      queueMicrotask(refreshDue);
      scheduleCloudSync();
    });
    const unsubProg = subscribeStudyProgress(() => {
      queueMicrotask(() => {
        if (!disposed) setDueCount(getDueCards(loadSrsCards()).length);
      });
      scheduleCloudSync();
    });
    const unsubSrs = subscribeSrs(() => {
      queueMicrotask(() => {
        if (!disposed) setDueCount(getDueCards(loadSrsCards()).length);
      });
      scheduleCloudSync();
    });
    return () => {
      disposed = true;
      unsubRep();
      unsubProg();
      unsubSrs();
    };
  }, []);

  const go = useCallback((next: View) => {
    setDrill(null);
    setRepSession(null);
    setView(next);
    if (next === 'review') {
      const synced = syncCardsFromRepertoires(loadRepertoires());
      setDueCount(getDueCards(synced).length);
    }
  }, []);

  const launchEngine = useCallback((moves: string[], color: Color) => {
    setDrill(null);
    setRepSession(null);
    setEngineSeed({ moves, color, key: Date.now() });
    setView('engine');
  }, []);

  const activeNav = (target: View) => !drill && !repSession && view === target;

  return (
    <div className="app">
      <header className="app-header">
        <button className="app-title" onClick={() => go('home')} title="Home">
          <span aria-hidden>♞</span> GambitGym
        </button>
        <nav className="app-nav" aria-label="Main sections">
          <button type="button" className={activeNav('home') ? 'active' : ''} onClick={() => go('home')}>
            Home
          </button>
          <button type="button" className={activeNav('openings') ? 'active' : ''} onClick={() => go('openings')}>
            Openings
          </button>
          <button type="button" className={activeNav('repertoire') ? 'active' : ''} onClick={() => go('repertoire')}>
            Repertoire
          </button>
          <button type="button" className={activeNav('review') ? 'active' : ''} onClick={() => go('review')}>
            Review{dueCount > 0 ? <span className="app-nav-badge">{dueCount}</span> : null}
          </button>
          <button type="button" className={activeNav('engine') ? 'active' : ''} onClick={() => go('engine')}>
            Engine
          </button>
          <button type="button" className={activeNav('games') ? 'active' : ''} onClick={() => go('games')}>
            My Games
          </button>
          <button type="button" className={activeNav('about') ? 'active' : ''} onClick={() => go('about')}>
            About
          </button>
        </nav>
        {index && (
          <span className="muted app-count">{index.openings.length.toLocaleString()} openings</span>
        )}
        <div className="app-header-end">
          <AccountMenu />
          <ExplorerSettingsMenu authError={authError} />
        </div>
      </header>
      <main className="app-main">
        {cloudBanner && (
          <div
            className={`app-cloud-banner ${cloudBanner.kind === 'err' ? 'is-err' : 'is-ok'}`}
            role={cloudBanner.kind === 'err' ? 'alert' : 'status'}
          >
            <span>{cloudBanner.text}</span>
            <button
              type="button"
              className="app-cloud-banner-close"
              onClick={() => setCloudBanner(null)}
              aria-label="Dismiss notification"
            >
              ×
            </button>
          </div>
        )}
        {!drill && !repSession && view === 'home' && (
          <LandingPage openingCount={index?.openings.length ?? 3865} onNavigate={go} />
        )}
        {!drill && !repSession && view === 'about' && <AboutPage onNavigate={go} />}
        {view !== 'home' && view !== 'about' && error && (
          <p className="app-status error">Could not load openings: {error}</p>
        )}
        {view !== 'home' && view !== 'about' && !error && !index && (
          <p className="app-status muted">Loading openings…</p>
        )}
        {index && !drill && !repSession && view === 'openings' && (
          <OpeningBrowser
            index={index}
            onTrain={(opening, color, mode) => setDrill({ opening, color, mode })}
            onRepVariations={(opening, color) => setRepSession({ opening, color })}
          />
        )}
        {index && !drill && !repSession && view === 'repertoire' && (
          <RepertoireView key={initialRepId ?? 'default'} index={index} initialRepId={initialRepId} />
        )}
        {index && !drill && !repSession && view === 'review' && (
          <ReviewView index={index} onOpenRepertoire={() => go('repertoire')} />
        )}
        {index && !drill && !repSession && view === 'engine' && (
          <EnginePlayView
            key={engineSeed?.key ?? 'default'}
            index={index}
            initialMoves={engineSeed?.moves}
            initialColor={engineSeed?.color}
            onExit={() => go('openings')}
          />
        )}
        {index && !drill && !repSession && view === 'games' && (
          <RecentGamesView
            index={index}
            onTrain={(opening, color, mode) => setDrill({ opening, color, mode })}
            onRepVariations={(opening, color) => setRepSession({ opening, color })}
            onPlayEngine={launchEngine}
          />
        )}
        {index && repSession && (
          <VariationSession
            key={`${repSession.opening.id}-${repSession.color}`}
            index={index}
            opening={repSession.opening}
            color={repSession.color}
            onExit={() => setRepSession(null)}
            onOpenInBuilder={(repId) => {
              setRepSession(null);
              setInitialRepId(repId);
              setView('repertoire');
            }}
          />
        )}
        {index && drill && (
          <DrillBoard
            key={`${drill.opening.id}-${drill.color}-${drill.mode}`}
            index={index}
            config={drill}
            onExit={() => setDrill(null)}
            onPlayEngine={launchEngine}
          />
        )}
      </main>
    </div>
  );
}
