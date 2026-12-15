import { useCallback, useEffect, useMemo, useState, type CSSProperties, type FormEvent } from 'react';
import { Chess } from 'chess.js';
import { Chessboard, type ChessboardOptions } from 'react-chessboard';
import type { Color, DrillMode, Opening, OpeningIndex, Repertoire } from '../../types';
import { START_FEN } from '../../lib/chess-utils';
import { useLichessAuth } from '../../lib/lichess-auth';
import {
  addMoveToRepertoire,
  loadRepertoires,
  saveRepertoires,
  subscribeRepertoires,
} from '../../lib/repertoire';
import {
  fetchChessComGames,
  fetchLichessGames,
  loadSavedGameAccounts,
  openingForGame,
  saveGameAccounts,
  type GamePlatform,
  type RecentGame,
} from '../../lib/recent-games';
import { GameAuditCard } from './GameAuditCard';
import { PrepReportPanel } from './PrepReportPanel';
import './RecentGamesView.css';

export interface RecentGamesViewProps {
  index: OpeningIndex;
  onTrain: (opening: Opening, color: Color, mode: DrillMode) => void;
  onRepVariations: (opening: Opening, color: Color) => void;
  onPlayEngine?: (moves: string[], color: Color) => void;
}

const LIGHT_SQUARE: CSSProperties = { backgroundColor: 'var(--sq-light)' };
const DARK_SQUARE: CSSProperties = { backgroundColor: 'var(--sq-dark)' };
const LIGHT_NOTATION: CSSProperties = { color: 'var(--sq-dark)', fontWeight: 600 };
const DARK_NOTATION: CSSProperties = { color: 'var(--sq-light)', fontWeight: 600 };
const LAST_MOVE: CSSProperties = { backgroundColor: 'rgba(224, 168, 74, 0.38)' };
const BOARD_STYLE: CSSProperties = { borderRadius: 6, boxShadow: 'var(--shadow)' };

function formatRelativeDate(epochMs: number): string {
  const diffDays = Math.floor((Date.now() - epochMs) / 86_400_000);
  if (diffDays <= 0) return 'Today';
  if (diffDays === 1) return 'Yesterday';
  if (diffDays < 30) return `${diffDays}d ago`;
  return new Date(epochMs).toLocaleDateString();
}

export default function RecentGamesView({ index, onTrain, onRepVariations, onPlayEngine }: RecentGamesViewProps) {
  const auth = useLichessAuth();
  const [repertoires, setRepertoires] = useState<Repertoire[]>(() => loadRepertoires());

  useEffect(() => {
    return subscribeRepertoires(() => setRepertoires(loadRepertoires()));
  }, []);

  const handleAddOpponentReply = useCallback(
    (repertoireId: string, epdBefore: string, san: string) => {
      const current = loadRepertoires();
      const target = current.find((r) => r.id === repertoireId);
      if (!target) return;
      const res = addMoveToRepertoire(target, epdBefore, san, { auto: false });
      if (!res || !res.added) return;
      const next = current.map((r) => (r.id === repertoireId ? res.repertoire : r));
      saveRepertoires(next);
      setRepertoires(next);
    },
    [],
  );

  const handleAddManyReplies = useCallback(
    (items: Array<{ repertoireId: string; epdBefore: string; san: string }>) => {
      let next = loadRepertoires();
      let changed = false;
      for (const item of items) {
        const target = next.find((r) => r.id === item.repertoireId);
        if (!target) continue;
        const res = addMoveToRepertoire(target, item.epdBefore, item.san, { auto: false });
        if (res && res.added) {
          next = next.map((r) => (r.id === item.repertoireId ? res.repertoire : r));
          changed = true;
        }
      }
      if (changed) {
        saveRepertoires(next);
        setRepertoires(next);
      }
    },
    [],
  );
  const [accounts, setAccounts] = useState(() => {
    const saved = loadSavedGameAccounts();
    if (!saved.lichess && auth?.username) {
      return { ...saved, lichess: auth.username };
    }
    return saved;
  });
  const platform = accounts.platform;
  const username = platform === 'lichess' ? accounts.lichess : accounts.chesscom;

  const [games, setGames] = useState<RecentGame[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'white' | 'black' | 'losses'>('all');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasLoaded, setHasLoaded] = useState(false);

  // Sync saved accounts
  useEffect(() => {
    saveGameAccounts(accounts);
  }, [accounts]);

  const setPlatform = (next: GamePlatform) => {
    setAccounts((prev) => ({ ...prev, platform: next }));
    setError(null);
  };

  const setUsername = (val: string) => {
    setAccounts((prev) => (prev.platform === 'lichess' ? { ...prev, lichess: val } : { ...prev, chesscom: val }));
  };

  const loadGames = useCallback(
    async (e?: FormEvent) => {
      e?.preventDefault();
      setLoading(true);
      setError(null);
      try {
        const list =
          platform === 'lichess'
            ? await fetchLichessGames(username, index, { max: 20, token: auth?.token })
            : await fetchChessComGames(username, index, { max: 20 });
        setGames(list);
        setSelectedId(list[0]?.id ?? null);
        setHasLoaded(true);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
      }
    },
    [platform, username, index, auth],
  );

  const filteredGames = useMemo(() => {
    return games.filter((g) => {
      if (filter === 'white') return g.userColor === 'white';
      if (filter === 'black') return g.userColor === 'black';
      if (filter === 'losses') return g.result === 'loss';
      return true;
    });
  }, [games, filter]);

  const selectedGame = useMemo(
    () => filteredGames.find((g) => g.id === selectedId) ?? filteredGames[0] ?? null,
    [filteredGames, selectedId],
  );

  const initialPly = useMemo(() => {
    if (!selectedGame) return 0;
    if (selectedGame.opening) return Math.min(selectedGame.opening.moves.length, selectedGame.moves.length);
    return Math.min(8, selectedGame.moves.length);
  }, [selectedGame]);

  const [stepState, setStepState] = useState<{ id: string; ply: number }>({ id: '', ply: 0 });
  const ply =
    selectedGame && stepState.id === selectedGame.id
      ? Math.max(0, Math.min(stepState.ply, selectedGame.moves.length))
      : initialPly;

  const goTo = (target: number) => {
    if (!selectedGame) return;
    setStepState({ id: selectedGame.id, ply: Math.max(0, Math.min(target, selectedGame.moves.length)) });
  };

  const boardState = useMemo(() => {
    const chess = new Chess(START_FEN);
    let lastFrom: string | null = null;
    let lastTo: string | null = null;
    if (selectedGame) {
      const limit = Math.min(ply, selectedGame.moves.length);
      for (let i = 0; i < limit; i++) {
        try {
          const m = chess.move(selectedGame.moves[i]);
          lastFrom = m.from;
          lastTo = m.to;
        } catch {
          break;
        }
      }
    }
    return { fen: chess.fen(), lastFrom, lastTo };
  }, [selectedGame, ply]);

  const squareStyles = useMemo(() => {
    const styles: Record<string, CSSProperties> = {};
    if (boardState.lastFrom && boardState.lastTo) {
      styles[boardState.lastFrom] = LAST_MOVE;
      styles[boardState.lastTo] = LAST_MOVE;
    }
    return styles;
  }, [boardState]);

  const boardOptions: ChessboardOptions = {
    id: 'recent-game-preview',
    position: boardState.fen,
    boardOrientation: selectedGame?.userColor ?? 'white',
    allowDragging: false,
    allowDrawingArrows: false,
    squareStyles,
    boardStyle: BOARD_STYLE,
    lightSquareStyle: LIGHT_SQUARE,
    darkSquareStyle: DARK_SQUARE,
    lightSquareNotationStyle: LIGHT_NOTATION,
    darkSquareNotationStyle: DARK_NOTATION,
    animationDurationInMs: 120,
  };

  const trainableOpening = selectedGame ? openingForGame(selectedGame) : null;
  const bookEndPly = selectedGame?.opening?.moves.length ?? 0;

  return (
    <div className="rg">
      <form className="rg-bar" onSubmit={loadGames}>
        <div className="rg-platforms" role="group" aria-label="Chess platform">
          <button
            type="button"
            className={platform === 'lichess' ? 'active' : ''}
            onClick={() => setPlatform('lichess')}
          >
            Lichess
          </button>
          <button
            type="button"
            className={platform === 'chesscom' ? 'active' : ''}
            onClick={() => setPlatform('chesscom')}
          >
            Chess.com
          </button>
        </div>

        <input
          type="text"
          className="rg-user-input"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          placeholder={platform === 'lichess' ? 'Lichess username' : 'Chess.com username'}
          aria-label={platform === 'lichess' ? 'Lichess username' : 'Chess.com username'}
        />

        <button type="submit" className="primary" disabled={loading || !username.trim()}>
          {loading ? 'Loading…' : 'Load last games'}
        </button>
      </form>

      {error && <div className="rg-error">{error}</div>}

      {!hasLoaded && !loading && (
        <div className="rg-empty-card">
          <h2>Check your recent games &amp; practice their openings</h2>
          <p className="muted">
            Enter your <strong>Lichess</strong> or <strong>Chess.com</strong> username above to pull your latest
            games. We’ll match every game against our 3,865-opening ECO tree and let you immediately drill the line or
            build deep player-data variations from it.
          </p>
        </div>
      )}

      {hasLoaded && games.length === 0 && !loading && !error && (
        <div className="rg-empty-card">
          <p className="muted">No standard chess games found for that account.</p>
        </div>
      )}

      {games.length > 0 && (
        <>
          <PrepReportPanel
            games={games}
            repertoires={repertoires}
            onAddReply={handleAddOpponentReply}
            onAddManyReplies={handleAddManyReplies}
            onSelectGame={(gameId, plyTarget) => {
              setFilter('all');
              setSelectedId(gameId);
              if (plyTarget !== undefined) setStepState({ id: gameId, ply: plyTarget });
            }}
          />
          <div className="rg-workspace">
          <section className="rg-list-col" aria-label="Recent games">
            <div className="rg-filters">
              {(['all', 'white', 'black', 'losses'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  className={filter === f ? 'active' : ''}
                  onClick={() => setFilter(f)}
                >
                  {f === 'all'
                    ? `All (${games.length})`
                    : f === 'white'
                      ? 'White'
                      : f === 'black'
                        ? 'Black'
                        : 'Losses'}
                </button>
              ))}
            </div>

            <ul className="rg-list">
              {filteredGames.map((g) => {
                const isSelected = selectedGame?.id === g.id;
                const opLabel = g.opening
                  ? `${g.opening.eco} · ${g.opening.name}`
                  : g.fallbackOpeningName ?? 'Unclassified opening';
                return (
                  <li key={g.id}>
                    <button
                      type="button"
                      className={`rg-item ${isSelected ? 'selected' : ''}`}
                      onClick={() => setSelectedId(g.id)}
                    >
                      <div className="rg-item-top">
                        <span className={`rg-res is-${g.result}`}>
                          {g.result === 'win' ? 'Win' : g.result === 'loss' ? 'Loss' : 'Draw'}
                        </span>
                        <span className="rg-vs">
                          <span className={`ob-swatch is-${g.userColor}`} aria-hidden />
                          vs <strong>{g.opponentName}</strong>
                          {g.opponentRating ? ` (${g.opponentRating})` : ''}
                        </span>
                        <span className="rg-meta muted">
                          {g.speed} · {formatRelativeDate(g.playedAt)}
                        </span>
                      </div>
                      <div className="rg-item-opening">{opLabel}</div>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>

          {selectedGame && trainableOpening && (
            <section className="rg-detail" aria-label="Selected game opening">
              <div className="rg-detail-head">
                <div>
                  <div className="rg-detail-eyebrow muted">
                    {selectedGame.platform === 'lichess' ? 'Lichess' : 'Chess.com'} ·{' '}
                    {selectedGame.userColor === 'white' ? 'Played White' : 'Played Black'} · {selectedGame.speed}
                  </div>
                  <h2>
                    {selectedGame.opening
                      ? `${selectedGame.opening.eco} ${selectedGame.opening.name}`
                      : selectedGame.fallbackOpeningName ?? 'Opening from game'}
                  </h2>
                </div>
                <a className="rg-ext-link" href={selectedGame.url} target="_blank" rel="noreferrer">
                  View game ↗
                </a>
              </div>

              <div className="rg-detail-body">
                <div className="rg-board-col">
                  <div className="rg-board-wrap">
                    <Chessboard options={boardOptions} />
                  </div>
                  <div className="rg-stepper">
                    <button type="button" onClick={() => goTo(0)} disabled={ply === 0} title="Start">
                      ⏮︎
                    </button>
                    <button type="button" onClick={() => goTo(ply - 1)} disabled={ply === 0} title="Previous">
                      ◀︎
                    </button>
                    <span className="muted rg-ply-label">
                      Move {Math.ceil(ply / 2)} · {ply}/{selectedGame.moves.length}
                    </span>
                    <button
                      type="button"
                      onClick={() => goTo(ply + 1)}
                      disabled={ply >= selectedGame.moves.length}
                      title="Next"
                    >
                      ▶︎
                    </button>
                    {bookEndPly > 0 && (
                      <button
                        type="button"
                        onClick={() => goTo(bookEndPly)}
                        disabled={ply === bookEndPly}
                        title="Jump to end of named opening"
                      >
                        Book end
                      </button>
                    )}
                  </div>
                </div>

                <div className="rg-side">
                  <GameAuditCard
                    game={selectedGame}
                    repertoires={repertoires}
                    onJumpToPly={goTo}
                    onAddOpponentReply={handleAddOpponentReply}
                  />

                  <div className="rg-actions-card">
                    <h3>Practice this opening as {selectedGame.userColor}</h3>
                    <p className="muted">
                      {selectedGame.opening
                        ? `Matched ${selectedGame.opening.name} (${selectedGame.opening.moves.length} book plies).`
                        : 'Practice the opening moves from this game or explore real-player continuations.'}
                    </p>
                    <button
                      type="button"
                      className="primary rg-cta"
                      onClick={() => onRepVariations(trainableOpening, selectedGame.userColor)}
                    >
                      Build &amp; rep all variations
                    </button>
                    <div className="rg-secondary-actions">
                      <button
                        type="button"
                        onClick={() => onTrain(trainableOpening, selectedGame.userColor, 'explore')}
                      >
                        Explore drill
                      </button>
                      <button
                        type="button"
                        onClick={() => onTrain(trainableOpening, selectedGame.userColor, 'line')}
                      >
                        Learn exact line
                      </button>
                    </div>
                    {onPlayEngine && (
                      <button
                        type="button"
                        onClick={() => onPlayEngine(selectedGame.moves.slice(0, ply), selectedGame.userColor)}
                      >
                        Analyze / play from here vs Stockfish
                      </button>
                    )}
                  </div>

                  <div className="rg-moves-card">
                    <h3>Game moves</h3>
                    <div className="rg-moves-list mono">
                      {selectedGame.moves.slice(0, 40).map((san, idx) => (
                        <button
                          key={`${idx}-${san}`}
                          type="button"
                          className={`rg-move-btn ${idx + 1 === ply ? 'current' : ''} ${idx < bookEndPly ? 'in-book' : ''}`}
                          onClick={() => goTo(idx + 1)}
                        >
                          {idx % 2 === 0 ? `${idx / 2 + 1}. ` : ''}
                          {san}
                        </button>
                      ))}
                      {selectedGame.moves.length > 40 && (
                        <span className="muted"> …+{selectedGame.moves.length - 40} plies</span>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </section>
          )}
        </div>
        </>
      )}
    </div>
  );
}
