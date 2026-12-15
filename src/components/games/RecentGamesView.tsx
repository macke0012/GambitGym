import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import { Chess } from 'chess.js';
import { Chessboard, type Arrow, type ChessboardOptions, type PieceDropHandlerArgs } from 'react-chessboard';
import type { Color, DrillMode, GameReviewResult, Opening, OpeningIndex, Repertoire, ReviewedMove } from '../../types';
import { START_FEN } from '../../lib/chess-utils';
import { evalWinPercent, formatEval, getSharedEngine } from '../../lib/engine';
import {
  TIER_META,
  deepenReviewedMove,
  getCachedGameReview,
  moverWinPercent,
  parsePgnGame,
  reviewGame,
} from '../../lib/game-review';
import { useLichessAuth } from '../../lib/lichess-auth';
import { trackFeatureUsed } from '../../lib/analytics';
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
import { GameReviewPanel, type LinePreviewState, type RetryMoveState } from './GameReviewPanel';
import { PrepReportPanel } from './PrepReportPanel';
import './RecentGamesView.css';
import StepIcon from '../StepIcon';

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
const LAST_MOVE: CSSProperties = { backgroundColor: 'color-mix(in srgb, var(--led) 46%, transparent)' };
const GOOD_MOVE_SQ: CSSProperties = { backgroundColor: 'color-mix(in srgb, var(--good) 36%, transparent)' };
const WARN_MOVE_SQ: CSSProperties = { backgroundColor: 'color-mix(in srgb, var(--warn) 44%, transparent)' };
const BAD_MOVE_SQ: CSSProperties = { backgroundColor: 'color-mix(in srgb, var(--bad) 40%, transparent)' };
const BOARD_STYLE: CSSProperties = { borderRadius: 6, boxShadow: 'var(--shadow)' };

function formatRelativeDate(epochMs: number): string {
  const diffDays = Math.floor((Date.now() - epochMs) / 86_400_000);
  if (diffDays <= 0) return 'Today';
  if (diffDays === 1) return 'Yesterday';
  if (diffDays < 30) return `${diffDays}d ago`;
  return new Date(epochMs).toLocaleDateString();
}

function squareCornerPercent(square: string, orientation: Color): { left: number; top: number } | null {
  const f = 'abcdefgh'.indexOf(square[0] ?? '');
  const r = '12345678'.indexOf(square[1] ?? '');
  if (f < 0 || r < 0) return null;
  const col = orientation === 'white' ? f : 7 - f;
  const row = orientation === 'white' ? 7 - r : r;
  return { left: (col + 1) * 12.5, top: row * 12.5 };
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

  const [pgnOpen, setPgnOpen] = useState(false);
  const [pgnText, setPgnText] = useState('');
  const [pgnColor, setPgnColor] = useState<Color>('white');

  const [reviewsByGame, setReviewsByGame] = useState<Record<string, GameReviewResult>>({});
  const [reviewingGameId, setReviewingGameId] = useState<string | null>(null);
  const [reviewProgress, setReviewProgress] = useState<{
    gameId: string;
    done: number;
    total: number;
    moves: ReviewedMove[];
  } | null>(null);
  const [reviewErrorState, setReviewErrorState] = useState<{ gameId: string; msg: string } | null>(null);
  const [deepeningPly, setDeepeningPly] = useState<number | null>(null);
  const [linePreviewState, setLinePreviewState] = useState<(LinePreviewState & { gameId: string }) | null>(null);
  const [retryWrap, setRetryWrap] = useState<(RetryMoveState & { gameId: string; fen: string | null }) | null>(null);

  const reviewAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      reviewAbortRef.current?.abort();
    };
  }, []);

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
    setLinePreviewState(null);
    setRetryWrap(null);
    setStepState({ id: selectedGame.id, ply: Math.max(0, Math.min(target, selectedGame.moves.length)) });
  };

  useEffect(() => {
    if (!selectedGame || reviewsByGame[selectedGame.id]) return;
    let cancelled = false;
    getCachedGameReview(selectedGame.id).then((cached) => {
      if (!cancelled && cached && cached.moves.length === selectedGame.moves.length) {
        setReviewsByGame((prev) => ({ ...prev, [selectedGame.id]: cached }));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [selectedGame, reviewsByGame]);

  const reviewError =
    selectedGame && reviewErrorState?.gameId === selectedGame.id ? reviewErrorState.msg : null;
  const linePreview =
    selectedGame && linePreviewState?.gameId === selectedGame.id ? linePreviewState : null;
  const retryState =
    selectedGame && retryWrap?.gameId === selectedGame.id ? retryWrap : null;
  const retryFen = retryState ? retryState.fen : null;

  const activeReview = selectedGame ? (reviewsByGame[selectedGame.id] ?? null) : null;
  const isAnalyzingSelected = selectedGame ? reviewingGameId === selectedGame.id : false;
  const activeReviewedMoves = useMemo(
    () =>
      activeReview?.moves ??
      (reviewProgress && selectedGame && reviewProgress.gameId === selectedGame.id
        ? reviewProgress.moves
        : []),
    [activeReview, reviewProgress, selectedGame],
  );
  const reviewByPly = useMemo(() => {
    const map = new Map<number, ReviewedMove>();
    for (const m of activeReviewedMoves) map.set(m.ply, m);
    return map;
  }, [activeReviewedMoves]);
  const activeReviewedMove = reviewByPly.get(ply) ?? null;

  const handleLoadPgn = useCallback(
    (e: FormEvent) => {
      e.preventDefault();
      setError(null);
      try {
        const parsed = parsePgnGame(pgnText, index, pgnColor);
        void trackFeatureUsed('pgn_review');
        setGames((prev) => [parsed, ...prev.filter((g) => g.id !== parsed.id)]);
        setSelectedId(parsed.id);
        setStepState({ id: parsed.id, ply: parsed.opening?.moves.length ?? 0 });
        setHasLoaded(true);
        setPgnOpen(false);
        setPgnText('');
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    },
    [pgnText, index, pgnColor],
  );

  const handleStartReview = useCallback(
    async (depth: number) => {
      if (!selectedGame) return;
      reviewAbortRef.current?.abort();
      const ctrl = new AbortController();
      reviewAbortRef.current = ctrl;
      setReviewingGameId(selectedGame.id);
      setReviewErrorState(null);
      setLinePreviewState(null);
      setRetryWrap(null);
      setReviewProgress({ gameId: selectedGame.id, done: 0, total: selectedGame.moves.length, moves: [] });
      void trackFeatureUsed('game_review');

      try {
        const result = await reviewGame(selectedGame, {
          depth,
          skipCache: activeReview?.depth === depth,
          signal: ctrl.signal,
          onProgress: (done, total, partial) => {
            if (ctrl.signal.aborted) return;
            setReviewProgress({ gameId: selectedGame.id, done, total, moves: partial });
          },
        });
        if (!ctrl.signal.aborted) {
          setReviewsByGame((prev) => ({ ...prev, [selectedGame.id]: result }));
          setReviewProgress(null);
          setReviewingGameId(null);
        }
      } catch (err) {
        if (ctrl.signal.aborted) return;
        setReviewErrorState({
          gameId: selectedGame.id,
          msg: err instanceof Error ? err.message : String(err),
        });
        setReviewingGameId(null);
      }
    },
    [selectedGame, activeReview],
  );

  const handleCancelReview = useCallback(() => {
    reviewAbortRef.current?.abort();
    reviewAbortRef.current = null;
    setReviewingGameId(null);
    setReviewProgress(null);
  }, []);

  const handleDeepenMove = useCallback(
    async (targetPly: number) => {
      if (!selectedGame || !activeReview) return;
      setDeepeningPly(targetPly);
      setReviewErrorState(null);
      try {
        const updated = await deepenReviewedMove(activeReview, targetPly, {
          bookEndPly: selectedGame.opening?.moves.length ?? 0,
        });
        setReviewsByGame((prev) => ({ ...prev, [selectedGame.id]: updated }));
      } catch (err) {
        setReviewErrorState({
          gameId: selectedGame.id,
          msg: err instanceof Error ? err.message : String(err),
        });
      } finally {
        setDeepeningPly(null);
      }
    },
    [selectedGame, activeReview],
  );

  const handleStartPreview = useCallback(
    (label: string, baseFen: string, sans: string[]) => {
      if (!selectedGame) return;
      setRetryWrap(null);
      setLinePreviewState({
        gameId: selectedGame.id,
        label,
        baseFen,
        sans,
        step: Math.min(1, sans.length),
      });
    },
    [selectedGame],
  );

  const handleStepPreview = useCallback((delta: number) => {
    setLinePreviewState((prev) =>
      prev
        ? { ...prev, step: Math.max(0, Math.min(prev.sans.length, prev.step + delta)) }
        : null,
    );
  }, []);

  const handleToggleRetry = useCallback(
    (move: ReviewedMove) => {
      if (!selectedGame) return;
      setLinePreviewState(null);
      setRetryWrap((prev) =>
        prev?.gameId === selectedGame.id && prev.ply === move.ply
          ? null
          : {
              gameId: selectedGame.id,
              ply: move.ply,
              status: 'trying',
              fen: null,
              feedback: `Find a stronger ${move.color} move instead of ${move.san} by moving a piece on the board.`,
            },
      );
    },
    [selectedGame],
  );

  const handleRetryDrop = useCallback(
    ({ sourceSquare, targetSquare }: PieceDropHandlerArgs): boolean => {
      if (
        !targetSquare ||
        !selectedGame ||
        !retryState ||
        !activeReviewedMove ||
        retryState.ply !== activeReviewedMove.ply
      ) {
        return false;
      }
      const chess = new Chess(activeReviewedMove.fenBefore);
      let moved;
      try {
        moved = chess.move({ from: sourceSquare, to: targetSquare, promotion: 'q' });
      } catch {
        return false;
      }
      const playedUci = `${moved.from}${moved.to}${moved.promotion ?? ''}`;
      const afterFen = chess.fen();
      const gameId = selectedGame.id;

      if (playedUci === activeReviewedMove.bestMoveUci) {
        setRetryWrap({
          gameId,
          ply: activeReviewedMove.ply,
          status: 'solved',
          fen: afterFen,
          feedback: `Exact best move! ${moved.san} solves the position cleanly.`,
        });
        return true;
      }

      if (playedUci === activeReviewedMove.uci) {
        setRetryWrap({
          gameId,
          ply: activeReviewedMove.ply,
          status: 'try-again',
          fen: afterFen,
          feedback: `That's the same move (${moved.san}) played in the game — reset and look for a stronger idea.`,
        });
        return true;
      }

      setRetryWrap({
        gameId,
        ply: activeReviewedMove.ply,
        status: 'trying',
        fen: afterFen,
        feedback: `Checking ${moved.san} with Stockfish…`,
      });
      getSharedEngine()
        .analyze(afterFen, { depth: 8 })
        .then((ev) => {
          const tryWin = moverWinPercent(ev, activeReviewedMove.color);
          const loss = Math.max(0, activeReviewedMove.winBefore - tryWin);
          if (loss <= 6) {
            setRetryWrap({
              gameId,
              ply: activeReviewedMove.ply,
              status: 'solved',
              fen: afterFen,
              feedback: `Strong alternative! ${moved.san} keeps the position solid (${formatEval(ev)}).`,
            });
          } else {
            setRetryWrap({
              gameId,
              ply: activeReviewedMove.ply,
              status: 'try-again',
              fen: afterFen,
              feedback: `${moved.san} still loses ~${Math.round(loss)}% win chance (${formatEval(ev)}). Compare with ${activeReviewedMove.bestMoveSan}.`,
            });
          }
        })
        .catch(() => {
          setRetryWrap({
            gameId,
            ply: activeReviewedMove.ply,
            status: 'try-again',
            fen: afterFen,
            feedback: `Tried ${moved.san} — engine's top move here was ${activeReviewedMove.bestMoveSan}.`,
          });
        });

      return true;
    },
    [selectedGame, retryState, activeReviewedMove],
  );

  const boardState = useMemo(() => {
    if (linePreview) {
      const chess = new Chess(linePreview.baseFen);
      let lastFrom: string | null = null;
      let lastTo: string | null = null;
      for (const san of linePreview.sans.slice(0, linePreview.step)) {
        try {
          const m = chess.move(san);
          lastFrom = m.from;
          lastTo = m.to;
        } catch {
          break;
        }
      }
      return { fen: chess.fen(), lastFrom, lastTo };
    }
    if (retryState && activeReviewedMove && retryState.ply === activeReviewedMove.ply) {
      return {
        fen: retryFen ?? activeReviewedMove.fenBefore,
        lastFrom: null,
        lastTo: null,
      };
    }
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
  }, [selectedGame, ply, linePreview, retryState, retryFen, activeReviewedMove]);

  const squareStyles = useMemo(() => {
    const styles: Record<string, CSSProperties> = {};
    if (boardState.lastFrom && boardState.lastTo) {
      let highlight = LAST_MOVE;
      if (!linePreview && activeReviewedMove) {
        const t = activeReviewedMove.tier;
        if (t === 'blunder' || t === 'miss') highlight = BAD_MOVE_SQ;
        else if (t === 'mistake' || t === 'inaccuracy') highlight = WARN_MOVE_SQ;
        else if (t === 'brilliant' || t === 'great' || t === 'best') highlight = GOOD_MOVE_SQ;
      }
      styles[boardState.lastFrom] = highlight;
      styles[boardState.lastTo] = highlight;
    }
    return styles;
  }, [boardState, linePreview, activeReviewedMove]);

  const arrows: Arrow[] = useMemo(() => {
    if (linePreview || retryState || !activeReviewedMove) return [];
    const tier = activeReviewedMove.tier;
    if (tier !== 'inaccuracy' && tier !== 'mistake' && tier !== 'blunder' && tier !== 'miss') {
      return [];
    }
    const uci = activeReviewedMove.bestMoveUci;
    if (!uci || uci.length < 4 || uci === activeReviewedMove.uci) return [];
    return [{ startSquare: uci.slice(0, 2), endSquare: uci.slice(2, 4), color: '#2a9d6a' }];
  }, [linePreview, retryState, activeReviewedMove]);

  const retryingHere = Boolean(
    retryState && activeReviewedMove && retryState.ply === activeReviewedMove.ply && retryState.status !== 'solved',
  );
  const retryTurnChar = activeReviewedMove?.color === 'black' ? 'b' : 'w';

  const boardOptions: ChessboardOptions = {
    id: 'recent-game-preview',
    position: boardState.fen,
    boardOrientation: selectedGame?.userColor ?? 'white',
    allowDragging: retryingHere,
    canDragPiece: ({ piece }) => retryingHere && piece.pieceType.startsWith(retryTurnChar),
    onPieceDrop: handleRetryDrop,
    allowDrawingArrows: false,
    squareStyles,
    arrows,
    boardStyle: BOARD_STYLE,
    lightSquareStyle: LIGHT_SQUARE,
    darkSquareStyle: DARK_SQUARE,
    lightSquareNotationStyle: LIGHT_NOTATION,
    darkSquareNotationStyle: DARK_NOTATION,
    animationDurationInMs: 180,
  };

  useEffect(() => {
    if (!selectedGame) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        if (linePreview) handleStepPreview(-1);
        else goTo(ply - 1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        if (linePreview) handleStepPreview(1);
        else goTo(ply + 1);
      } else if (e.key === 'Home') {
        e.preventDefault();
        goTo(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        goTo(selectedGame.moves.length);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const boardEvalPct = activeReviewedMove ? evalWinPercent(activeReviewedMove.evalAfter) : 50;
  const boardEvalText = activeReviewedMove ? formatEval(activeReviewedMove.evalAfter) : null;
  const boardBadgeCorner =
    !linePreview &&
    !retryState &&
    activeReviewedMove &&
    selectedGame &&
    activeReviewedMove.tier !== 'book' &&
    activeReviewedMove.tier !== 'good' &&
    activeReviewedMove.tier !== 'excellent'
      ? squareCornerPercent(activeReviewedMove.to, selectedGame.userColor)
      : null;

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

        <button
          type="button"
          className={pgnOpen ? 'active' : ''}
          onClick={() => setPgnOpen((v) => !v)}
        >
          {pgnOpen ? 'Close PGN' : 'Paste PGN'}
        </button>
      </form>

      {pgnOpen && (
        <form className="rg-pgn-box" onSubmit={handleLoadPgn}>
          <textarea
            value={pgnText}
            onChange={(e) => setPgnText(e.target.value)}
            rows={4}
            placeholder="Paste any chess game PGN here to run full move-by-move Game Review…"
            aria-label="Game PGN"
          />
          <div className="rg-pgn-foot">
            <div className="rg-platforms" role="group" aria-label="Your color in pasted game">
              <button
                type="button"
                className={pgnColor === 'white' ? 'active' : ''}
                onClick={() => setPgnColor('white')}
              >
                White
              </button>
              <button
                type="button"
                className={pgnColor === 'black' ? 'active' : ''}
                onClick={() => setPgnColor('black')}
              >
                Black
              </button>
            </div>
            <button type="submit" className="primary" disabled={!pgnText.trim()}>
              Load PGN
            </button>
          </div>
        </form>
      )}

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
                  <h2>
                    {selectedGame.opening
                      ? `${selectedGame.opening.eco} ${selectedGame.opening.name}`
                      : selectedGame.fallbackOpeningName ?? 'Opening from game'}
                  </h2>
                  <p className="rg-detail-sub muted">
                    {selectedGame.platform === 'lichess' ? 'Lichess' : 'Chess.com'} ·{' '}
                    {selectedGame.userColor === 'white' ? 'Played White' : 'Played Black'} · {selectedGame.speed}
                  </p>
                </div>
                <a className="rg-ext-link" href={selectedGame.url} target="_blank" rel="noreferrer">
                  View game
                  <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
                    <path d="M4 2h6v6M10 2 3 9" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </a>
              </div>

              <div className="rg-detail-body">
                <div className="rg-board-col">
                  {boardEvalText && (
                    <div className="rg-eval-strip" aria-label={`Position evaluation ${boardEvalText}`}>
                      <div className="rg-eval-track">
                        <div className="rg-eval-white" style={{ width: `${boardEvalPct}%` }} />
                        <span className="rg-eval-mid" aria-hidden />
                      </div>
                      <span className="rg-eval-val led">{boardEvalText}</span>
                    </div>
                  )}
                  <div className="rg-board-wrap">
                    <Chessboard options={boardOptions} />
                    {boardBadgeCorner && activeReviewedMove && (
                      <span
                        key={activeReviewedMove.ply}
                        className={`rg-sq-badge is-${activeReviewedMove.tier}`}
                        style={{
                          left: `${boardBadgeCorner.left}%`,
                          top: `${boardBadgeCorner.top}%`,
                        }}
                        aria-hidden
                      >
                        {TIER_META[activeReviewedMove.tier].symbol}
                      </span>
                    )}
                  </div>
                  <div className="rg-stepper">
                    <button type="button" onClick={() => goTo(0)} disabled={ply === 0} title="Start" aria-label="Start position">
                      <StepIcon kind="first" />
                    </button>
                    <button type="button" onClick={() => goTo(ply - 1)} disabled={ply === 0} title="Previous" aria-label="Previous move">
                      <StepIcon kind="prev" />
                    </button>
                    <span className="muted rg-ply-label">
                      Move {Math.ceil(ply / 2)} · {ply}/{selectedGame.moves.length}
                    </span>
                    <button
                      type="button"
                      onClick={() => goTo(ply + 1)}
                      disabled={ply >= selectedGame.moves.length}
                      title="Next"
                      aria-label="Next move"
                    >
                      <StepIcon kind="next" />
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
                  <GameReviewPanel
                    game={selectedGame}
                    ply={ply}
                    review={activeReview}
                    analyzing={isAnalyzingSelected}
                    progress={
                      reviewProgress && reviewProgress.gameId === selectedGame.id ? reviewProgress : null
                    }
                    error={reviewError}
                    deepeningPly={deepeningPly}
                    linePreview={linePreview}
                    retryState={retryState}
                    onStartReview={handleStartReview}
                    onCancelReview={handleCancelReview}
                    onDeepenMove={handleDeepenMove}
                    onJumpToPly={goTo}
                    onStartPreview={handleStartPreview}
                    onStepPreview={handleStepPreview}
                    onStopPreview={() => setLinePreviewState(null)}
                    onToggleRetry={handleToggleRetry}
                    onPlayFromHere={
                      onPlayEngine ? (moves) => onPlayEngine(moves, selectedGame.userColor) : undefined
                    }
                  />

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
                      {selectedGame.moves.map((san, idx) => {
                        const reviewed = reviewByPly.get(idx + 1);
                        const tierClass = reviewed ? `tier-${reviewed.tier}` : '';
                        return (
                          <button
                            key={`${idx}-${san}`}
                            type="button"
                            className={`rg-move-btn ${idx + 1 === ply ? 'current' : ''} ${idx < bookEndPly ? 'in-book' : ''} ${tierClass}`}
                            onClick={() => goTo(idx + 1)}
                            title={reviewed ? `${TIER_META[reviewed.tier].label}: ${reviewed.headline}` : undefined}
                          >
                            {idx % 2 === 0 ? `${idx / 2 + 1}. ` : ''}
                            {san}
                            {reviewed && reviewed.tier !== 'book' && reviewed.tier !== 'good' && reviewed.tier !== 'excellent' && (
                              <span className={`rg-move-sym is-${reviewed.tier}`}>
                                {TIER_META[reviewed.tier].symbol}
                              </span>
                            )}
                          </button>
                        );
                      })}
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
