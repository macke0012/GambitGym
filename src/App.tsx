import { useCallback, useEffect, useState } from 'react';
import type { Announcement, Color, DrillConfig, DrillMode, Opening, OpeningIndex } from './types';
import { loadOpenings } from './lib/openings';
import { completeLoginFromUrl } from './lib/lichess-auth';
import {
  isCloudConfigured,
  completeCloudAuthFromUrl,
  loadCloudSession,
  scheduleCloudSync,
  syncWithCloud,
  useCloudSession,
} from './lib/cloud-sync';
import {
  checkIsAdmin,
  dismissAnnouncementId,
  fetchActiveAnnouncements,
  loadDismissedAnnouncementIds,
} from './lib/admin';
import {
  recordVisitOncePerSession,
  trackFeatureUsed,
  trackOpeningPractice,
} from './lib/analytics';
import { toggleThemeMode, useThemeMode } from './lib/theme';
import { loadRepertoires, subscribeRepertoires } from './lib/repertoire';
import { subscribeStudyProgress } from './lib/study-progress';
import { getDueCards, loadSrsCards, subscribeSrs, syncCardsFromRepertoires } from './lib/srs';
import LandingPage from './components/LandingPage';
import AboutPage from './components/AboutPage';
import { AnnouncementModal } from './components/AnnouncementModal';
import AdminView from './components/admin/AdminView';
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

type View = 'home' | 'openings' | 'repertoire' | 'review' | 'engine' | 'games' | 'about' | 'admin';

function initialViewFromHash(): View {
  try {
    if (typeof window !== 'undefined' && window.location.hash === '#admin') {
      return 'admin';
    }
  } catch {
    // ignore
  }
  return 'home';
}

export default function App() {
  const [index, setIndex] = useState<OpeningIndex | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [cloudBanner, setCloudBanner] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [view, setView] = useState<View>(initialViewFromHash);
  const [drill, setDrill] = useState<DrillConfig | null>(null);
  const [repSession, setRepSession] = useState<{ opening: Opening; color: Color } | null>(null);
  const [initialRepId, setInitialRepId] = useState<string | undefined>(undefined);
  const [engineSeed, setEngineSeed] = useState<{ moves: string[]; color: Color; key: number } | null>(null);
  const [dueCount, setDueCount] = useState<number>(() => getDueCards(loadSrsCards()).length);
  const [isAdmin, setIsAdmin] = useState(false);
  const [activeModal, setActiveModal] = useState<Announcement | null>(null);
  const [modalIsPreview, setModalIsPreview] = useState(false);
  const cloudSession = useCloudSession();
  const theme = useThemeMode();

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
              ? `Signed in as ${res.email} and synced.`
              : 'Signed in and synced.',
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
    void recordVisitOncePerSession();
    fetchActiveAnnouncements().then((list) => {
      if (disposed || list.length === 0) return;
      const dismissed = new Set(loadDismissedAnnouncementIds());
      const next = list.find((a) => !dismissed.has(a.id));
      if (next) {
        setModalIsPreview(false);
        setActiveModal(next);
      }
    });
    const onHashChange = () => {
      if (window.location.hash === '#admin') {
        setDrill(null);
        setRepSession(null);
        setView('admin');
      }
    };
    window.addEventListener('hashchange', onHashChange);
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
      window.removeEventListener('hashchange', onHashChange);
      unsubRep();
      unsubProg();
      unsubSrs();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    checkIsAdmin().then((ok) => {
      if (!cancelled) setIsAdmin(ok);
    });
    return () => {
      cancelled = true;
    };
  }, [cloudSession?.user.id]);

  const startDrill = useCallback((opening: Opening, color: Color, mode: DrillMode) => {
    void trackOpeningPractice(opening, color, mode);
    setDrill({ opening, color, mode });
  }, []);

  const startRepSession = useCallback((opening: Opening, color: Color) => {
    void trackOpeningPractice(opening, color, 'variations');
    void trackFeatureUsed('variations');
    setRepSession({ opening, color });
  }, []);

  const go = useCallback((next: View) => {
    setDrill(null);
    setRepSession(null);
    setView(next);
    if (next === 'admin') {
      try {
        if (window.location.hash !== '#admin') history.replaceState(history.state, '', '#admin');
      } catch {
        // ignore
      }
    } else {
      try {
        if (window.location.hash === '#admin') history.replaceState(history.state, '', window.location.pathname + window.location.search);
      } catch {
        // ignore
      }
    }
    if (next === 'review') {
      const synced = syncCardsFromRepertoires(loadRepertoires());
      setDueCount(getDueCards(synced).length);
      void trackFeatureUsed('review_srs');
    } else if (next === 'engine') {
      void trackFeatureUsed('engine');
    } else if (next === 'games') {
      void trackFeatureUsed('my_games');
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
          {isAdmin && (
            <button type="button" className={activeNav('admin') ? 'active' : ''} onClick={() => go('admin')}>
              Admin
            </button>
          )}
        </nav>
        {index && (
          <span className="muted app-count">{index.openings.length.toLocaleString()} openings</span>
        )}
        <div className="app-header-end">
          <button
            type="button"
            className="app-theme-btn"
            onClick={toggleThemeMode}
            title={theme === 'dark' ? 'Switch to Light theme' : 'Switch to Dark theme'}
            aria-label={theme === 'dark' ? 'Switch to Light theme' : 'Switch to Dark theme'}
          >
            {theme === 'dark' ? (
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <circle cx="12" cy="12" r="4" />
                <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
              </svg>
            ) : (
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path d="M21 12.79A9 9 0 1 1 11.21 3a7 7 0 0 0 9.79 9.79z" />
              </svg>
            )}
          </button>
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
        {!drill && !repSession && view === 'admin' && (
          <AdminView
            onNavigate={go}
            onPreviewAnnouncement={(ann) => {
              setModalIsPreview(true);
              setActiveModal(ann);
            }}
          />
        )}
        {view !== 'home' && view !== 'about' && view !== 'admin' && error && (
          <p className="app-status error">Could not load openings: {error}</p>
        )}
        {view !== 'home' && view !== 'about' && view !== 'admin' && !error && !index && (
          <p className="app-status muted">Loading openings…</p>
        )}
        {index && !drill && !repSession && view === 'openings' && (
          <OpeningBrowser
            index={index}
            onTrain={startDrill}
            onRepVariations={startRepSession}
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
            onTrain={startDrill}
            onRepVariations={startRepSession}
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
      <AnnouncementModal
        announcement={activeModal}
        onDismiss={(id) => {
          if (!modalIsPreview) dismissAnnouncementId(id);
          setActiveModal(null);
        }}
        onAction={(id, targetView) => {
          if (!modalIsPreview) dismissAnnouncementId(id);
          setActiveModal(null);
          go(targetView);
        }}
      />
    </div>
  );
}
