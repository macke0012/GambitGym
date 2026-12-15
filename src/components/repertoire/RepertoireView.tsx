import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Chess, type Square } from 'chess.js';
import {
  Chessboard,
  defaultArrowOptions,
  type Arrow,
  type ChessboardOptions,
  type PieceDropHandlerArgs,
  type SquareHandlerArgs,
} from 'react-chessboard';
import type { Color, MoveStat, OpeningIndex, Repertoire } from '../../types';
import { START_FEN, toEpd } from '../../lib/chess-utils';
import { usePositionStats } from '../../lib/explorer';
import { useExplorerSettings } from '../../lib/settings';
import {
  addMoveToRepertoire,
  autoAddOpponentReplies,
  countRepertoireStats,
  createRepertoire,
  ensureDefaultRepertoires,
  findRepertoireGaps,
  loadRepertoires,
  removeMoveFromRepertoire,
  saveRepertoires,
  setPositionNote,
  subscribeRepertoires,
  turnOfEpd,
} from '../../lib/repertoire';
import {
  buildRepertoireFromStats,
  extractRepertoireLines,
  type BuildProgress,
  type RepertoireLine,
} from '../../lib/repertoire-builder';
import ExplorerStats from '../explorer/ExplorerStats';
import { uciSquares } from '../explorer/format';
import PgnModal from './PgnModal';
import StarterTemplatesModal from './StarterTemplatesModal';
import MoveTree from './MoveTree';
import RepertoireTrainer from './RepertoireTrainer';
import './RepertoireView.css';
import StepIcon from '../StepIcon';

export interface RepertoireViewProps {
  index: OpeningIndex;
  initialRepId?: string;
}

const LIGHT_SQUARE: CSSProperties = { backgroundColor: 'var(--sq-light)' };
const DARK_SQUARE: CSSProperties = { backgroundColor: 'var(--sq-dark)' };
const LIGHT_NOTATION: CSSProperties = { color: 'var(--sq-dark)', fontWeight: 600 };
const DARK_NOTATION: CSSProperties = { color: 'var(--sq-light)', fontWeight: 600 };
const LAST_MOVE: CSSProperties = { backgroundColor: 'color-mix(in srgb, var(--warn) 42%, transparent)' };
const SELECTED_SQ: CSSProperties = { backgroundColor: 'color-mix(in srgb, var(--accent) 35%, transparent)' };
const TARGET_SQ: CSSProperties = {
  backgroundImage: 'radial-gradient(circle, rgba(47, 111, 79, 0.45) 0 18%, transparent 20%)',
};
const CAPTURE_TARGET_SQ: CSSProperties = {
  backgroundImage: 'radial-gradient(circle, transparent 0 66%, rgba(47, 111, 79, 0.45) 68% 78%, transparent 80%)',
};
const BOARD_STYLE: CSSProperties = { borderRadius: 6, boxShadow: 'var(--shadow)' };
const ARROW_OPTIONS = { ...defaultArrowOptions, opacity: 0.85 };

export default function RepertoireView({ index, initialRepId }: RepertoireViewProps) {
  const [repertoires, setRepertoires] = useState<Repertoire[]>(() =>
    ensureDefaultRepertoires(loadRepertoires()),
  );
  const [activeId, setActiveId] = useState<string>(() => {
    if (initialRepId && repertoires.some((r) => r.id === initialRepId)) return initialRepId;
    return repertoires[0].id;
  });
  const activeRep = useMemo(
    () => repertoires.find((r) => r.id === activeId) ?? repertoires[0],
    [repertoires, activeId],
  );

  const savingSelfRef = useRef(false);

  useEffect(() => {
    savingSelfRef.current = true;
    saveRepertoires(repertoires);
    savingSelfRef.current = false;
  }, [repertoires]);

  useEffect(() => {
    return subscribeRepertoires(() => {
      if (savingSelfRef.current) return;
      const latest = ensureDefaultRepertoires(loadRepertoires());
      setRepertoires(latest);
    });
  }, []);

  const [moves, setMoves] = useState<string[]>([]);
  const [flipped, setFlipped] = useState(false);
  const [selectedSquare, setSelectedSquare] = useState<string | null>(null);
  const [hoveredUci, setHoveredUci] = useState<string | null>(null);
  const [autoReply, setAutoReply] = useState(true);
  const [autoNotice, setAutoNotice] = useState<string | null>(null);
  const [sideTab, setSideTab] = useState<'explorer' | 'tree' | 'gaps'>('explorer');
  const [showPgn, setShowPgn] = useState(false);
  const [showStarters, setShowStarters] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [newColor, setNewColor] = useState<Color>('white');
  const [trainingLines, setTrainingLines] = useState<RepertoireLine[] | null>(null);
  const [showBuilder, setShowBuilder] = useState(false);
  const [buildDepth, setBuildDepth] = useState<number>(18);
  const [buildBreadth, setBuildBreadth] = useState<'main' | 'common' | 'broad'>('common');
  const [buildProgress, setBuildProgress] = useState<BuildProgress | null>(null);
  const buildAbortRef = useRef<AbortController | null>(null);

  // Track an opponent position EPD that just resulted from a user move, so we auto-add replies once stats load.
  const pendingAutoEpdRef = useRef<string | null>(null);

  const [settings] = useExplorerSettings();

  const updateActiveRep = useCallback(
    (updater: (rep: Repertoire) => Repertoire) => {
      setRepertoires((prev) => prev.map((r) => (r.id === activeRep.id ? updater(r) : r)));
    },
    [activeRep.id],
  );

  // Replay `moves` to derive current FEN, EPD, last move squares, and legal moves.
  const boardState = useMemo(() => {
    const chess = new Chess(START_FEN);
    let lastFrom: string | null = null;
    let lastTo: string | null = null;
    for (const san of moves) {
      const m = chess.move(san);
      lastFrom = m.from;
      lastTo = m.to;
    }
    return {
      chess,
      fen: chess.fen(),
      epd: toEpd(chess.fen()),
      lastFrom,
      lastTo,
    };
  }, [moves]);

  const { fen, epd } = boardState;
  const isUserTurn = turnOfEpd(epd) === activeRep.color;
  const orientation: Color = flipped
    ? activeRep.color === 'white'
      ? 'black'
      : 'white'
    : activeRep.color;

  const { stats, loading: statsLoading } = usePositionStats(fen, index);

  // Auto-add popular opponent replies when stats arrive for a pending opponent position.
  useEffect(() => {
    if (!autoReply || statsLoading || !stats) return;
    if (pendingAutoEpdRef.current !== epd) return;
    pendingAutoEpdRef.current = null;

    if (turnOfEpd(epd) === activeRep.color) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      const { repertoire: next, added } = autoAddOpponentReplies(activeRep, epd, stats, {
        minShare: settings.minShare,
        minGames: settings.minGames,
      });
      if (added.length > 0) {
        updateActiveRep(() => next);
        setAutoNotice(
          `Auto-added ${added.length} opponent ${added.length === 1 ? 'reply' : 'replies'}: ${added
            .map((m) => m.san)
            .join(', ')}`,
        );
      }
    });
    return () => {
      cancelled = true;
    };
  }, [autoReply, statsLoading, stats, epd, activeRep, settings.minShare, settings.minGames, updateActiveRep]);

  const currentNode = activeRep.nodes[epd];
  const savedMoves = useMemo(() => currentNode?.moves ?? [], [currentNode]);
  const currentNote = currentNode?.note ?? '';
  const namedOpening = useMemo(() => index.nameFor(moves), [index, moves]);
  const gaps = useMemo(() => findRepertoireGaps(activeRep, index), [activeRep, index]);
  const repStats = useMemo(() => countRepertoireStats(activeRep), [activeRep]);
  const allLines = useMemo(() => extractRepertoireLines(activeRep, index), [activeRep, index]);

  const handleAutoBuild = useCallback(async () => {
    buildAbortRef.current?.abort();
    const ctrl = new AbortController();
    buildAbortRef.current = ctrl;

    const breadthConfig =
      buildBreadth === 'main'
        ? { minOpponentShare: 0.15, maxOpponentBranches: 2, maxPositions: 55 }
        : buildBreadth === 'broad'
          ? { minOpponentShare: 0.04, maxOpponentBranches: 4, maxPositions: 110 }
          : { minOpponentShare: 0.08, maxOpponentBranches: 3, maxPositions: 80 };

    setBuildProgress({ positionsFetched: 0, maxPositions: breadthConfig.maxPositions, addedMoves: 0 });
    setAutoNotice(null);

    try {
      const res = await buildRepertoireFromStats(activeRep, {
        index,
        settings,
        seedMoves: moves,
        targetPlies: buildDepth,
        minOpponentShare: breadthConfig.minOpponentShare,
        maxOpponentBranches: breadthConfig.maxOpponentBranches,
        maxPositions: breadthConfig.maxPositions,
        onProgress: setBuildProgress,
        signal: ctrl.signal,
      });
      updateActiveRep(() => res.repertoire);
      setBuildProgress(null);
      setShowBuilder(false);
      setAutoNotice(
        `Built ${res.lines.length} variation${res.lines.length === 1 ? '' : 's'} (${res.addedMoves} new moves from ${res.positionsFetched} positions)` +
          (res.notice ? ` · ${res.notice}` : ''),
      );
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setBuildProgress(null);
      } else {
        setBuildProgress(null);
        setAutoNotice('Could not finish auto-building variations.');
      }
    }
  }, [activeRep, index, settings, moves, buildDepth, buildBreadth, updateActiveRep]);

  const cancelAutoBuild = useCallback(() => {
    buildAbortRef.current?.abort();
    setBuildProgress(null);
  }, []);

  const playAndSaveMove = useCallback(
    (san: string) => {
      const res = addMoveToRepertoire(activeRep, fen, san);
      if (!res) return false;
      const wasUserTurn = turnOfEpd(epd) === activeRep.color;
      if (res.added) {
        updateActiveRep(() => res.repertoire);
      }
      if (wasUserTurn && autoReply) {
        pendingAutoEpdRef.current = res.move.resultEpd;
      } else {
        pendingAutoEpdRef.current = null;
      }
      setAutoNotice(null);
      setSelectedSquare(null);
      setHoveredUci(null);
      setMoves((prev) => [...prev, res.move.san]);
      return true;
    },
    [activeRep, fen, epd, autoReply, updateActiveRep],
  );

  const handlePieceDrop = useCallback(
    ({ sourceSquare, targetSquare }: PieceDropHandlerArgs) => {
      if (!targetSquare || sourceSquare === targetSquare) return false;
      const legal = boardState.chess
        .moves({ square: sourceSquare as Square, verbose: true })
        .find((m) => m.to === targetSquare);
      if (!legal) return false;
      return playAndSaveMove(legal.san);
    },
    [boardState.chess, playAndSaveMove],
  );

  const handleSquareClick = useCallback(
    ({ square }: SquareHandlerArgs) => {
      if (selectedSquare) {
        if (selectedSquare === square) {
          setSelectedSquare(null);
          return;
        }
        const legal = boardState.chess
          .moves({ square: selectedSquare as Square, verbose: true })
          .find((m) => m.to === square);
        if (legal) {
          playAndSaveMove(legal.san);
          return;
        }
      }
      const piece = boardState.chess.get(square as Square);
      const turnCode = boardState.chess.turn();
      if (piece && piece.color === turnCode) {
        setSelectedSquare(square);
      } else {
        setSelectedSquare(null);
      }
    },
    [selectedSquare, boardState.chess, playAndSaveMove],
  );

  const handleAutoAddNow = useCallback(() => {
    if (!stats || isUserTurn) return;
    const { repertoire: next, added } = autoAddOpponentReplies(activeRep, epd, stats, {
      minShare: settings.minShare,
      minGames: settings.minGames,
    });
    if (added.length > 0) {
      updateActiveRep(() => next);
      setAutoNotice(`Added ${added.map((m) => m.san).join(', ')}`);
    } else {
      setAutoNotice('No new popular replies above threshold');
    }
  }, [stats, isUserTurn, activeRep, epd, settings.minShare, settings.minGames, updateActiveRep]);

  const handleSelectRepertoire = (id: string) => {
    setActiveId(id);
    setMoves([]);
    setFlipped(false);
    setSelectedSquare(null);
    setAutoNotice(null);
    pendingAutoEpdRef.current = null;
  };

  const handleCreateRepertoire = () => {
    const created = createRepertoire(newName, newColor);
    setRepertoires((prev) => [...prev, created]);
    setActiveId(created.id);
    setMoves([]);
    setFlipped(false);
    setCreating(false);
    setNewName('');
  };

  const handleDeleteRepertoire = () => {
    if (repertoires.length <= 1) return;
    const remaining = repertoires.filter((r) => r.id !== activeRep.id);
    setRepertoires(remaining);
    setActiveId(remaining[0].id);
    setMoves([]);
  };

  // Square highlights & arrows
  const squareStyles = useMemo(() => {
    const styles: Record<string, CSSProperties> = {};
    if (boardState.lastFrom && boardState.lastTo) {
      styles[boardState.lastFrom] = LAST_MOVE;
      styles[boardState.lastTo] = LAST_MOVE;
    }
    if (selectedSquare) {
      styles[selectedSquare] = SELECTED_SQ;
      const targets = boardState.chess.moves({ square: selectedSquare as Square, verbose: true });
      for (const t of targets) {
        styles[t.to] = t.captured ? CAPTURE_TARGET_SQ : TARGET_SQ;
      }
    }
    return styles;
  }, [boardState, selectedSquare]);

  const arrows = useMemo<Arrow[]>(() => {
    const list: Arrow[] = [];
    for (const m of savedMoves) {
      const sq = uciSquares(m.uci);
      if (sq) {
        list.push({ startSquare: sq.from, endSquare: sq.to, color: 'rgba(12, 11, 10, 0.78)' });
      }
    }
    if (hoveredUci) {
      const sq = uciSquares(hoveredUci);
      if (sq) {
        list.push({ startSquare: sq.from, endSquare: sq.to, color: defaultArrowOptions.colors.default });
      }
    }
    return list;
  }, [savedMoves, hoveredUci]);

  const boardOptions: ChessboardOptions = {
    id: 'repertoire-board',
    position: fen,
    boardOrientation: orientation,
    allowDragging: true,
    onPieceDrop: handlePieceDrop,
    onSquareClick: handleSquareClick,
    squareStyles,
    arrows,
    arrowOptions: ARROW_OPTIONS,
    boardStyle: BOARD_STYLE,
    lightSquareStyle: LIGHT_SQUARE,
    darkSquareStyle: DARK_SQUARE,
    lightSquareNotationStyle: LIGHT_NOTATION,
    darkSquareNotationStyle: DARK_NOTATION,
    animationDurationInMs: 150,
  };

  const canStepForward = savedMoves.length > 0;

  if (trainingLines && trainingLines.length > 0) {
    return (
      <RepertoireTrainer
        index={index}
        repertoire={activeRep}
        lines={trainingLines}
        onExit={() => setTrainingLines(null)}
      />
    );
  }

  return (
    <div className="rep">
      <div className="rep-toolbar">
        <div className="rep-selector">
          <label htmlFor="rep-select" className="muted">
            Repertoire
          </label>
          <select
            id="rep-select"
            value={activeRep.id}
            onChange={(e) => handleSelectRepertoire(e.target.value)}
          >
            {repertoires.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name} ({r.color === 'white' ? 'White' : 'Black'})
              </option>
            ))}
          </select>
          <button type="button" onClick={() => setCreating((v) => !v)}>
            + New
          </button>
          {repertoires.length > 1 && (
            <button type="button" onClick={handleDeleteRepertoire} title="Delete repertoire">
              Delete
            </button>
          )}
        </div>

        <div className="rep-toolbar-meta">
          <span
            className="rep-summary"
            aria-label={`${allLines.length} line${allLines.length === 1 ? '' : 's'}, ${repStats.userMoves} moves, ${gaps.length} gap${gaps.length === 1 ? '' : 's'}`}
          >
            <span className="rep-count" aria-hidden>
              <span className="led">{allLines.length}</span>
              {allLines.length === 1 ? 'line' : 'lines'}
            </span>
            <span className="rep-count" aria-hidden>
              <span className="led">{repStats.userMoves}</span>
              moves
            </span>
            <span className={gaps.length > 0 ? 'rep-count has-gaps' : 'rep-count'} aria-hidden>
              <span className="led">{gaps.length}</span>
              {gaps.length === 1 ? 'gap' : 'gaps'}
            </span>
          </span>
          <button type="button" onClick={() => setShowBuilder((v) => !v)}>
            Auto-build variations
          </button>
          <button type="button" onClick={() => setShowStarters(true)}>
            Starter packs
          </button>
          <button type="button" onClick={() => setShowPgn(true)}>
            Import / Export PGN
          </button>
          <button
            type="button"
            className="primary"
            disabled={allLines.length === 0}
            onClick={() => setTrainingLines(allLines)}
            title={allLines.length === 0 ? 'Add or auto-build moves first' : 'Drill every variation in this repertoire'}
          >
            Train variations ({allLines.length})
          </button>
        </div>
      </div>

      {showBuilder && (
        <div className="rep-builder-bar">
          <div className="rep-builder-info">
            <strong>Auto-build from player data</strong>
            <span className="muted">
              Crawls {settings.source === 'lichess' ? 'Lichess players' : 'Masters'} stats from{' '}
              {moves.length === 0 ? 'the starting position' : `move ${Math.ceil(moves.length / 2)} (${namedOpening?.name ?? 'current position'})`}{' '}
              and creates deep main lines &amp; common variations.
            </span>
          </div>
          <div className="rep-builder-controls">
            <label>
              <span className="muted">Depth</span>
              <select
                value={buildDepth}
                onChange={(e) => setBuildDepth(Number(e.target.value))}
                disabled={buildProgress !== null}
              >
                <option value={14}>7 moves (14 plies)</option>
                <option value={18}>9 moves (18 plies)</option>
                <option value={22}>11 moves (22 plies)</option>
                <option value={26}>13 moves (26 plies)</option>
              </select>
            </label>
            <label>
              <span className="muted">Breadth</span>
              <select
                value={buildBreadth}
                onChange={(e) => setBuildBreadth(e.target.value as 'main' | 'common' | 'broad')}
                disabled={buildProgress !== null}
              >
                <option value="main">Mainlines (≥15%)</option>
                <option value="common">Common variations (≥8%)</option>
                <option value="broad">Broad (≥4%)</option>
              </select>
            </label>
            {buildProgress ? (
              <div className="rep-build-progress">
                <span className="muted">
                  Explored {buildProgress.positionsFetched}/{buildProgress.maxPositions} positions ·{' '}
                  {buildProgress.addedMoves} moves added…
                </span>
                <button type="button" onClick={cancelAutoBuild}>
                  Cancel
                </button>
              </div>
            ) : (
              <>
                <button type="button" className="primary" onClick={handleAutoBuild}>
                  Build variations
                </button>
                <button type="button" onClick={() => setShowBuilder(false)}>
                  Close
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {creating && (
        <div className="rep-new-bar">
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Repertoire name (e.g. Sicilian Najdorf)"
            aria-label="New repertoire name"
          />
          <div className="rep-color-toggle" role="group" aria-label="Repertoire colour">
            <button
              type="button"
              className={newColor === 'white' ? 'active' : ''}
              onClick={() => setNewColor('white')}
            >
              White
            </button>
            <button
              type="button"
              className={newColor === 'black' ? 'active' : ''}
              onClick={() => setNewColor('black')}
            >
              Black
            </button>
          </div>
          <button type="button" className="primary" onClick={handleCreateRepertoire}>
            Create
          </button>
          <button type="button" onClick={() => setCreating(false)}>
            Cancel
          </button>
        </div>
      )}

      <div className="rep-workspace">
        <div className="rep-board-col">
          <div className="rep-pos-header">
            <div>
              <strong>{namedOpening ? `${namedOpening.eco} ${namedOpening.name}` : 'Starting Position'}</strong>
              <span className={`rep-turn-badge ${isUserTurn ? 'yours' : 'opp'}`}>
                {isUserTurn ? 'Your turn' : 'Opponent turn'}
              </span>
            </div>
            <label className="rep-auto-toggle">
              <input
                type="checkbox"
                checked={autoReply}
                onChange={(e) => setAutoReply(e.target.checked)}
              />
              Auto-add popular replies
            </label>
          </div>

          <div className="rep-board-wrap">
            <Chessboard options={boardOptions} />
          </div>

          <div className="rep-board-controls">
            <button
              type="button"
              onClick={() => {
                setMoves([]);
                setSelectedSquare(null);
              }}
              disabled={moves.length === 0}
              title="Go to start"
              aria-label="Go to start"
            >
              <StepIcon kind="first" />
            </button>
            <button
              type="button"
              onClick={() => {
                setMoves((m) => m.slice(0, -1));
                setSelectedSquare(null);
              }}
              disabled={moves.length === 0}
              title="Back one move"
              aria-label="Back one move"
            >
              <StepIcon kind="prev" />
            </button>
            <button
              type="button"
              onClick={() => {
                if (canStepForward) {
                  setMoves((m) => [...m, savedMoves[0].san]);
                  setSelectedSquare(null);
                }
              }}
              disabled={!canStepForward}
              title="Forward along main repertoire move"
              aria-label="Forward along main repertoire move"
            >
              <StepIcon kind="next" />
            </button>
            <button type="button" onClick={() => setFlipped((f) => !f)} title="Flip board">
              Flip
            </button>
          </div>

          {moves.length > 0 && (
            <div className="rep-breadcrumbs" aria-label="Current line">
              <button type="button" className="rep-crumb" onClick={() => setMoves([])}>
                Start
              </button>
              {moves.map((san, idx) => (
                <button
                  key={`${idx}-${san}`}
                  type="button"
                  className={`rep-crumb ${idx === moves.length - 1 ? 'current' : ''}`}
                  onClick={() => setMoves(moves.slice(0, idx + 1))}
                >
                  {idx % 2 === 0 ? `${idx / 2 + 1}. ` : ''}
                  {san}
                </button>
              ))}
            </div>
          )}

          {autoNotice && <div className="rep-notice">{autoNotice}</div>}
        </div>

        <aside className="rep-panel">
          <div className="rep-saved-card">
            <div className="rep-card-head">
              <h3>Repertoire moves here</h3>
              {!isUserTurn && (
                <button
                  type="button"
                  className="rep-mini-btn"
                  onClick={handleAutoAddNow}
                  disabled={!stats || statsLoading}
                >
                  Auto-add replies
                </button>
              )}
            </div>
            {savedMoves.length === 0 ? (
              <p className="muted rep-empty-msg">
                {isUserTurn
                  ? 'No move chosen yet. Play a move on the board or pick one from Explorer below.'
                  : 'No opponent replies saved here yet. Play a move, pick from Explorer, or click Auto-add replies.'}
              </p>
            ) : (
              <div className="rep-move-chips">
                {savedMoves.map((m) => (
                  <div key={m.san} className="rep-move-chip">
                    <button
                      type="button"
                      className="rep-move-chip-go"
                      onClick={() => setMoves((prev) => [...prev, m.san])}
                      title={`Step into ${m.san}`}
                    >
                      {moves.length % 2 === 0 ? `${moves.length / 2 + 1}. ` : `${Math.floor(moves.length / 2) + 1}… `}
                      {m.san}
                      {m.auto && <span className="rep-auto-tag">auto</span>}
                    </button>
                    <button
                      type="button"
                      className="rep-move-chip-del"
                      aria-label={`Remove ${m.san}`}
                      onClick={() => updateActiveRep((r) => removeMoveFromRepertoire(r, epd, m.san))}
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rep-note-card">
            <label htmlFor="rep-note-input">
              <h3>Position note</h3>
            </label>
            <textarea
              id="rep-note-input"
              rows={2}
              value={currentNote}
              onChange={(e) => {
                const val = e.target.value;
                updateActiveRep((r) => setPositionNote(r, epd, val));
              }}
              placeholder="Key ideas, plans, or reminders for this position…"
            />
          </div>

          <div className="rep-tabs-card">
            <div className="rep-panel-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={sideTab === 'explorer'}
                className={sideTab === 'explorer' ? 'active' : ''}
                onClick={() => setSideTab('explorer')}
              >
                Explorer
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={sideTab === 'tree'}
                className={sideTab === 'tree' ? 'active' : ''}
                onClick={() => setSideTab('tree')}
              >
                Tree
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={sideTab === 'gaps'}
                className={sideTab === 'gaps' ? 'active' : ''}
                onClick={() => setSideTab('gaps')}
              >
                Gaps ({gaps.length})
              </button>
            </div>

            {sideTab === 'explorer' ? (
              <div className="rep-explorer-wrap">
                <ExplorerStats
                  stats={stats}
                  loading={statsLoading}
                  ply={moves.length}
                  onHover={(m: MoveStat | null) => setHoveredUci(m?.uci ?? null)}
                  onPick={(m: MoveStat) => playAndSaveMove(m.san)}
                  pickHint={(m) => `Add ${m.san} to repertoire`}
                />
              </div>
            ) : sideTab === 'tree' ? (
              <MoveTree
                repertoire={activeRep}
                currentMoves={moves}
                onSelectPath={(path) => {
                  setMoves(path);
                  setSelectedSquare(null);
                  setAutoNotice(null);
                }}
              />
            ) : (
              <div className="rep-gaps-list">
                {gaps.length === 0 ? (
                  <p className="muted rep-empty-msg">
                    No unanswered positions! Every opponent reply in this repertoire has a response.
                  </p>
                ) : (
                  <ul>
                    {gaps.map((gap) => (
                      <li key={gap.epd}>
                        <button
                          type="button"
                          className="rep-gap-item"
                          onClick={() => {
                            setMoves(gap.moves);
                            setSelectedSquare(null);
                            setAutoNotice(null);
                          }}
                        >
                          <span className="rep-gap-moves mono">
                            {gap.moves.length === 0
                              ? 'Starting position (1. ?)'
                              : gap.moves
                                  .map((san, i) => (i % 2 === 0 ? `${i / 2 + 1}. ${san}` : san))
                                  .join(' ')}
                          </span>
                          {gap.opening && (
                            <span className="rep-gap-opening muted">
                              {gap.opening.eco} {gap.opening.name}
                            </span>
                          )}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        </aside>
      </div>

      {showPgn && (
        <PgnModal
          repertoire={activeRep}
          onImport={(updated) => updateActiveRep(() => updated)}
          onClose={() => setShowPgn(false)}
        />
      )}

      {showStarters && (
        <StarterTemplatesModal
          onSelectTemplate={(rep) => {
            setRepertoires((prev) => [...prev, rep]);
            setActiveId(rep.id);
            setMoves([]);
            setFlipped(false);
            setSelectedSquare(null);
            setAutoNotice(`Added starter pack "${rep.name}"`);
            setShowStarters(false);
          }}
          onClose={() => setShowStarters(false)}
        />
      )}
    </div>
  );
}
