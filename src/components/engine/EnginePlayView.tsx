import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { Chess, type Square } from 'chess.js';
import {
  Chessboard,
  defaultArrowOptions,
  type Arrow,
  type ChessboardOptions,
  type PieceDropHandlerArgs,
  type PieceHandlerArgs,
  type SquareHandlerArgs,
} from 'react-chessboard';
import type { Color, EngineEval, OpeningIndex } from '../../types';
import { START_FEN } from '../../lib/chess-utils';
import { formatEval, getSharedEngine } from '../../lib/engine';
import { uciSquares } from '../explorer/format';
import EvalBar from './EvalBar';
import './EnginePlayView.css';

export type EnginePlayMode = 'play' | 'punish';

export interface EnginePlayViewProps {
  index: OpeningIndex;
  initialMoves?: string[];
  initialColor?: Color;
  initialMode?: EnginePlayMode;
  onExit?: () => void;
}

const SKILL_LEVELS = [1, 5, 10, 15, 20] as const;
type SkillLevel = (typeof SKILL_LEVELS)[number];

const SKILL_LABELS: Record<SkillLevel, string> = {
  1: '1 (Beginner)',
  5: '5 (Casual)',
  10: '10 (Intermediate)',
  15: '15 (Strong)',
  20: '20 (Max)',
};

const EVAL_DEPTH = 12;
const ENGINE_MOVE_DEPTH = 12;
const ENGINE_REPLY_MIN_MS = 160;
const MISTAKE_CP_THRESHOLD = 120;

const LIGHT_SQUARE: CSSProperties = { backgroundColor: 'var(--sq-light)' };
const DARK_SQUARE: CSSProperties = { backgroundColor: 'var(--sq-dark)' };
const LIGHT_NOTATION: CSSProperties = { color: 'var(--sq-dark)', fontWeight: 600 };
const DARK_NOTATION: CSSProperties = { color: 'var(--sq-light)', fontWeight: 600 };
const NOTATION_SIZE: CSSProperties = { fontSize: 'clamp(9px, 1.6vw, 12px)' };
const DROP_SQUARE: CSSProperties = { boxShadow: 'inset 0 0 0 3px var(--epv-drop)' };
const BOARD_STYLE: CSSProperties = { borderRadius: 'var(--radius)', boxShadow: 'var(--shadow)' };
const LAST_MOVE_STYLE: CSSProperties = { backgroundColor: 'var(--epv-last-move)' };
const SELECTED_STYLE: CSSProperties = { backgroundColor: 'var(--epv-selected)' };
const MISTAKE_SQUARE_STYLE: CSSProperties = { backgroundColor: 'var(--epv-mistake-sq)' };
const TARGET_STYLE: CSSProperties = {
  backgroundImage: 'radial-gradient(circle, var(--epv-target) 0 17%, transparent 19%)',
};
const CAPTURE_TARGET_STYLE: CSSProperties = {
  backgroundImage: 'radial-gradient(circle, transparent 0 66%, var(--epv-target) 68% 78%, transparent 80%)',
};
const ARROW_OPTIONS = { ...defaultArrowOptions, opacity: 0.85 };

interface PendingMistakeCheck {
  fenBefore: string;
  fenAfter: string;
  playedSan: string;
  moveToSquare: string;
}

interface MistakeAlert {
  fenBefore: string;
  fenAfter: string;
  playedSan: string;
  moveToSquare: string;
  bestMoveUci: string;
  bestMoveSan: string | null;
  cpDrop: number | null;
  reason: string;
}

interface EvalState {
  byFen: Record<string, EngineEval>;
  latest: EngineEval | null;
}

function sanitizeInitialMoves(initialMoves?: string[]): string[] {
  if (!initialMoves || initialMoves.length === 0) return [];
  const chess = new Chess(START_FEN);
  const valid: string[] = [];
  for (const san of initialMoves) {
    try {
      const m = chess.move(san);
      valid.push(m.san);
    } catch {
      break;
    }
  }
  return valid;
}

function uciToSan(fen: string, uci: string): string | null {
  const sq = uciSquares(uci);
  if (!sq) return null;
  try {
    const chess = new Chess(fen);
    const promotion = uci.length > 4 ? uci[4] : undefined;
    const m = chess.move({ from: sq.from, to: sq.to, promotion });
    return m.san;
  } catch {
    return null;
  }
}

function toUserScore(
  ev: EngineEval,
  userColor: Color,
): { cp: number | null; mate: number | null; effectiveCp: number } {
  const sign = userColor === 'white' ? 1 : -1;
  const cp = ev.cp !== null ? ev.cp * sign : null;
  const mate = ev.mate !== null ? ev.mate * sign : null;
  let effectiveCp = 0;
  if (mate !== null) {
    if (mate > 0) effectiveCp = 10000 - mate * 10;
    else if (mate < 0) effectiveCp = -10000 + Math.abs(mate) * 10;
  } else if (cp !== null) {
    effectiveCp = cp;
  }
  return { cp, mate, effectiveCp };
}

function assessMistake(
  evBefore: EngineEval,
  evAfter: EngineEval,
  userColor: Color,
  fenBefore: string,
  playedSan: string,
  moveToSquare: string,
): MistakeAlert | null {
  const bestMoveSan = evBefore.bestMoveUci ? uciToSan(fenBefore, evBefore.bestMoveUci) : null;
  if (bestMoveSan && bestMoveSan === playedSan) {
    return null;
  }

  const before = toUserScore(evBefore, userColor);
  const after = toUserScore(evAfter, userColor);

  const allowsMate =
    after.mate !== null &&
    after.mate < 0 &&
    (before.mate === null || before.mate > 0);

  const missedForcedMate =
    before.mate !== null &&
    before.mate > 0 &&
    (after.mate === null || after.mate < 0) &&
    before.effectiveCp - after.effectiveCp >= MISTAKE_CP_THRESHOLD;

  const bothCp = before.cp !== null && after.cp !== null;
  const cpDrop = bothCp ? Math.round(before.cp! - after.cp!) : null;
  const lostCp = cpDrop !== null && cpDrop >= MISTAKE_CP_THRESHOLD;

  if (!allowsMate && !missedForcedMate && !lostCp) {
    return null;
  }

  let reason: string;
  if (allowsMate && after.mate !== null) {
    const mateMoves = Math.abs(after.mate);
    reason = `Allows mate in ${mateMoves} (was ${formatEval(evBefore)})`;
  } else if (missedForcedMate && before.mate !== null) {
    reason = `Missed mate in ${before.mate} (eval now ${formatEval(evAfter)})`;
  } else {
    reason = `Lost ${cpDrop} cp (${formatEval(evBefore)} → ${formatEval(evAfter)})`;
  }

  return {
    fenBefore,
    fenAfter: '',
    playedSan,
    moveToSquare,
    bestMoveUci: evBefore.bestMoveUci,
    bestMoveSan,
    cpDrop: cpDrop !== null && cpDrop > 0 ? cpDrop : null,
    reason,
  };
}

function terminalEvalFor(chess: Chess): EngineEval {
  if (chess.isCheckmate()) {
    // Side to move is checkmated; the other side won.
    return {
      cp: null,
      mate: chess.turn() === 'b' ? 1 : -1,
      depth: 0,
      bestMoveUci: '',
      pvUci: [],
    };
  }
  return { cp: 0, mate: null, depth: 0, bestMoveUci: '', pvUci: [] };
}

function gameResultText(chess: Chess): string {
  if (chess.isCheckmate()) {
    return chess.turn() === 'b' ? 'Checkmate — White wins (1–0)' : 'Checkmate — Black wins (0–1)';
  }
  if (chess.isStalemate()) return 'Draw by stalemate (½–½)';
  if (chess.isInsufficientMaterial()) return 'Draw — insufficient material (½–½)';
  if (chess.isThreefoldRepetition()) return 'Draw by threefold repetition (½–½)';
  if (chess.isDraw()) return 'Draw (½–½)';
  return 'Game over';
}

function isAbortError(err: unknown): boolean {
  return (
    (err instanceof Error && err.name === 'AbortError') ||
    (typeof DOMException !== 'undefined' && err instanceof DOMException && err.name === 'AbortError')
  );
}

function waitMs(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error('Aborted'));
      return;
    }
    const id = window.setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(id);
      reject(new Error('Aborted'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export default function EnginePlayView({
  index,
  initialMoves,
  initialColor = 'white',
  initialMode = 'play',
  onExit,
}: EnginePlayViewProps) {
  const [mode, setMode] = useState<EnginePlayMode>(initialMode);
  const [userColor, setUserColor] = useState<Color>(initialColor);
  const [orientation, setOrientation] = useState<Color>(initialColor);
  const [skillLevel, setSkillLevel] = useState<SkillLevel>(10);
  const [moves, setMoves] = useState<string[]>(() => sanitizeInitialMoves(initialMoves));
  const [selectedSquare, setSelectedSquare] = useState<string | null>(null);
  const [pendingCheck, setPendingCheck] = useState<PendingMistakeCheck | null>(null);
  const [mistake, setMistake] = useState<MistakeAlert | null>(null);
  const [evalState, setEvalState] = useState<EvalState>({ byFen: {}, latest: null });
  const [engineError, setEngineError] = useState<string | null>(null);

  const rootRef = useRef<HTMLDivElement>(null);
  const movesRef = useRef<HTMLOListElement>(null);
  const bestArrowColor = useCssVar(rootRef, '--epv-best-arrow', '#2f8f4f');

  const { game, currentFen, lastMoveSquares } = useMemo(() => {
    const g = new Chess(START_FEN);
    let last: { from: string; to: string } | null = null;
    for (const san of moves) {
      try {
        const m = g.move(san);
        last = { from: m.from, to: m.to };
      } catch {
        break;
      }
    }
    return { game: g, currentFen: g.fen(), lastMoveSquares: last };
  }, [moves]);

  const userTurnChar = userColor === 'white' ? 'w' : 'b';
  const isUserTurn = game.turn() === userTurnChar;
  const isGameOver = game.isGameOver();
  const named = useMemo(() => index.nameFor(moves), [index, moves]);

  const isCheckingMistake =
    mode === 'punish' && pendingCheck !== null && pendingCheck.fenAfter === currentFen;
  const activeMistake =
    mode === 'punish' && mistake !== null && mistake.fenAfter === currentFen ? mistake : null;
  const needsEngineMove =
    !isGameOver && !isUserTurn && !isCheckingMistake && activeMistake === null;
  const needsUserTurnEval =
    !isGameOver && isUserTurn && !isCheckingMistake && !evalState.byFen[currentFen];

  const canUserMove = isUserTurn && !isGameOver && !isCheckingMistake && activeMistake === null;
  const canUndo = isUserTurn ? moves.length >= 2 : moves.length >= 1;

  // Effect 1: Punish-the-Mistake verification before Stockfish replies.
  useEffect(() => {
    if (!isCheckingMistake || !pendingCheck) return;
    const ctrl = new AbortController();
    const engine = getSharedEngine();
    const check = pendingCheck;

    const run = async () => {
      try {
        const evBefore =
          evalState.byFen[check.fenBefore] ??
          (await engine.analyze(check.fenBefore, {
            depth: EVAL_DEPTH,
            skillLevel: 20,
            signal: ctrl.signal,
          }));

        if (ctrl.signal.aborted) return;

        const posAfter = new Chess(check.fenAfter);
        if (posAfter.isCheckmate()) {
          const term = terminalEvalFor(posAfter);
          setEvalState((prev) => ({
            byFen: { ...prev.byFen, [check.fenBefore]: evBefore, [check.fenAfter]: term },
            latest: term,
          }));
          setPendingCheck(null);
          setEngineError(null);
          return;
        }

        const evAfter = posAfter.isDraw()
          ? terminalEvalFor(posAfter)
          : await engine.analyze(check.fenAfter, {
              depth: EVAL_DEPTH,
              skillLevel: 20,
              signal: ctrl.signal,
            });

        if (ctrl.signal.aborted) return;

        const assessed = assessMistake(
          evBefore,
          evAfter,
          userColor,
          check.fenBefore,
          check.playedSan,
          check.moveToSquare,
        );

        setEvalState((prev) => ({
          byFen: { ...prev.byFen, [check.fenBefore]: evBefore, [check.fenAfter]: evAfter },
          latest: evAfter,
        }));
        setPendingCheck(null);
        setEngineError(null);
        if (assessed) {
          setMistake({ ...assessed, fenAfter: check.fenAfter });
        }
      } catch (err) {
        if (ctrl.signal.aborted || isAbortError(err)) return;
        setPendingCheck(null);
        setEngineError(err instanceof Error ? err.message : String(err));
      }
    };

    void run();
    return () => {
      ctrl.abort();
    };
  }, [isCheckingMistake, pendingCheck, evalState.byFen, userColor]);

  // Effect 2: Compute Stockfish's reply (and eval if missing) when it's Stockfish's turn.
  useEffect(() => {
    if (!needsEngineMove) return;
    const ctrl = new AbortController();
    const engine = getSharedEngine();
    const effectiveSkill = mode === 'punish' ? 20 : skillLevel;
    const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const fen = currentFen;

    const run = async () => {
      try {
        let ev20 = evalState.byFen[fen];
        if (!ev20) {
          ev20 = await engine.analyze(fen, {
            depth: EVAL_DEPTH,
            skillLevel: 20,
            signal: ctrl.signal,
          });
          if (ctrl.signal.aborted) return;
          setEvalState((prev) => ({
            byFen: { ...prev.byFen, [fen]: ev20! },
            latest: ev20!,
          }));
        }

        const moveResult =
          effectiveSkill === 20
            ? ev20
            : await engine.analyze(fen, {
                depth: ENGINE_MOVE_DEPTH,
                skillLevel: effectiveSkill,
                signal: ctrl.signal,
              });

        if (ctrl.signal.aborted) return;

        const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
        await waitMs(ENGINE_REPLY_MIN_MS - (now - startedAt), ctrl.signal);
        if (ctrl.signal.aborted) return;

        const g = new Chess(fen);
        let replySan = moveResult.bestMoveUci ? uciToSan(fen, moveResult.bestMoveUci) : null;
        if (!replySan) {
          const legal = g.moves();
          replySan = legal[0] ?? null;
        }
        if (replySan) {
          setEngineError(null);
          setMoves((prev) => {
            // Verify position still matches before appending.
            const checkGame = new Chess(START_FEN);
            for (const s of prev) checkGame.move(s);
            if (checkGame.fen() !== fen) return prev;
            return [...prev, replySan];
          });
        }
      } catch (err) {
        if (ctrl.signal.aborted || isAbortError(err)) return;
        setEngineError(err instanceof Error ? err.message : String(err));
      }
    };

    void run();
    return () => {
      ctrl.abort();
    };
  }, [needsEngineMove, currentFen, mode, skillLevel, evalState.byFen]);

  // Effect 3: Evaluate the current position when it's the user's turn for live EvalBar & baseline.
  useEffect(() => {
    if (!needsUserTurnEval) return;
    const ctrl = new AbortController();
    const fen = currentFen;

    getSharedEngine()
      .analyze(fen, { depth: EVAL_DEPTH, skillLevel: 20, signal: ctrl.signal })
      .then(
        (ev) => {
          if (ctrl.signal.aborted) return;
          setEngineError(null);
          setEvalState((prev) => ({
            byFen: { ...prev.byFen, [fen]: ev },
            latest: ev,
          }));
        },
        (err) => {
          if (ctrl.signal.aborted || isAbortError(err)) return;
          setEngineError(err instanceof Error ? err.message : String(err));
        },
      );

    return () => {
      ctrl.abort();
    };
  }, [needsUserTurnEval, currentFen]);

  // Keep the move list scrolled to the latest move.
  useEffect(() => {
    const el = movesRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [moves.length]);

  // ---- Move & UI handlers ------------------------------------------------------------------

  function tryUserMove(from: string, to: string): boolean {
    if (!canUserMove) return false;
    setSelectedSquare(null);
    const fenBefore = currentFen;
    const g = new Chess(fenBefore);
    let played = null;
    try {
      played = g.move({ from, to });
    } catch {
      try {
        played = g.move({ from, to, promotion: 'q' });
      } catch {
        return false;
      }
    }
    if (!played) return false;

    const fenAfter = g.fen();
    setEngineError(null);
    setMistake(null);
    setMoves((prev) => [...prev, played.san]);
    if (mode === 'punish') {
      setPendingCheck({
        fenBefore,
        fenAfter,
        playedSan: played.san,
        moveToSquare: played.to,
      });
    } else {
      setPendingCheck(null);
    }
    return true;
  }

  function handlePieceDrop({ sourceSquare, targetSquare }: PieceDropHandlerArgs): boolean {
    if (!targetSquare) {
      setSelectedSquare(null);
      return false;
    }
    if (targetSquare === sourceSquare) return false;
    return tryUserMove(sourceSquare, targetSquare);
  }

  function handlePieceDrag({ square }: PieceHandlerArgs) {
    if (!canUserMove || !square) return;
    const piece = game.get(square as Square);
    if (piece && piece.color === userTurnChar) {
      setSelectedSquare(square);
    }
  }

  function handleSquareClick({ square }: SquareHandlerArgs) {
    if (!canUserMove) {
      setSelectedSquare(null);
      return;
    }
    if (selectedSquare && selectedSquare !== square) {
      const targets = game.moves({ square: selectedSquare as Square, verbose: true });
      if (targets.some((t) => t.to === square)) {
        tryUserMove(selectedSquare, square);
        return;
      }
    }
    const piece = game.get(square as Square);
    if (piece && piece.color === userTurnChar) {
      setSelectedSquare(selectedSquare === square ? null : square);
      return;
    }
    setSelectedSquare(null);
  }

  function handleUndo() {
    if (!canUndo) return;
    const pliesToPop = isUserTurn ? 2 : 1;
    setSelectedSquare(null);
    setPendingCheck(null);
    setMistake(null);
    setEngineError(null);
    setMoves((prev) => prev.slice(0, Math.max(0, prev.length - pliesToPop)));
  }

  function handleUndoAndRetry() {
    setSelectedSquare(null);
    setPendingCheck(null);
    setMistake(null);
    setEngineError(null);
    setMoves((prev) => prev.slice(0, Math.max(0, prev.length - 1)));
  }

  function handlePlayOn() {
    setMistake(null);
    setPendingCheck(null);
    setEngineError(null);
  }

  function handleReset() {
    setSelectedSquare(null);
    setPendingCheck(null);
    setMistake(null);
    setEngineError(null);
    setMoves(sanitizeInitialMoves(initialMoves));
  }

  function handleModeChange(nextMode: EnginePlayMode) {
    if (nextMode === mode) return;
    setMode(nextMode);
    setPendingCheck(null);
    setMistake(null);
    setEngineError(null);
  }

  function handleColorChange(nextColor: Color) {
    if (nextColor === userColor) return;
    setUserColor(nextColor);
    setOrientation(nextColor);
    setSelectedSquare(null);
    setPendingCheck(null);
    setMistake(null);
    setEngineError(null);
  }

  // ---- Derived board styling & status ------------------------------------------------------

  const displayedEval = isGameOver
    ? terminalEvalFor(game)
    : (evalState.byFen[currentFen] ?? evalState.latest);
  const isEvalAnalyzing = !isGameOver && !evalState.byFen[currentFen];

  const squareStyles = useMemo(() => {
    const styles: Record<string, CSSProperties> = {};
    const add = (sq: string, style: CSSProperties) => {
      styles[sq] = { ...styles[sq], ...style };
    };
    if (lastMoveSquares) {
      add(lastMoveSquares.from, LAST_MOVE_STYLE);
      add(lastMoveSquares.to, LAST_MOVE_STYLE);
    }
    if (activeMistake) {
      add(activeMistake.moveToSquare, MISTAKE_SQUARE_STYLE);
    }
    if (selectedSquare && canUserMove) {
      add(selectedSquare, SELECTED_STYLE);
      const legal = game.moves({ square: selectedSquare as Square, verbose: true });
      for (const m of legal) {
        add(m.to, m.captured ? CAPTURE_TARGET_STYLE : TARGET_STYLE);
      }
    }
    return styles;
  }, [lastMoveSquares, activeMistake, selectedSquare, canUserMove, game]);

  const arrows: Arrow[] = useMemo(() => {
    if (!activeMistake?.bestMoveUci) return [];
    const sq = uciSquares(activeMistake.bestMoveUci);
    if (!sq) return [];
    return [{ startSquare: sq.from, endSquare: sq.to, color: bestArrowColor }];
  }, [activeMistake, bestArrowColor]);

  const boardOptions: ChessboardOptions = {
    id: 'engine-play-chessboard',
    position: currentFen,
    boardOrientation: orientation,
    allowDragging: canUserMove,
    canDragPiece: ({ piece }) => canUserMove && piece.pieceType.startsWith(userTurnChar),
    onPieceDrop: handlePieceDrop,
    onPieceDrag: handlePieceDrag,
    onSquareClick: handleSquareClick,
    squareStyles,
    arrows,
    arrowOptions: ARROW_OPTIONS,
    animationDurationInMs: 220,
    lightSquareStyle: LIGHT_SQUARE,
    darkSquareStyle: DARK_SQUARE,
    lightSquareNotationStyle: LIGHT_NOTATION,
    darkSquareNotationStyle: DARK_NOTATION,
    alphaNotationStyle: NOTATION_SIZE,
    numericNotationStyle: NOTATION_SIZE,
    dropSquareStyle: DROP_SQUARE,
    boardStyle: BOARD_STYLE,
  };

  let statusTone: 'neutral' | 'good' | 'bad' | 'muted' = 'neutral';
  let statusText = 'Your move';
  if (engineError) {
    statusTone = 'bad';
    statusText = `Engine error: ${engineError}`;
  } else if (isGameOver) {
    statusTone = 'good';
    statusText = gameResultText(game);
  } else if (activeMistake) {
    statusTone = 'bad';
    statusText = `Mistake! ${activeMistake.playedSan} — ${activeMistake.reason}`;
  } else if (isCheckingMistake) {
    statusTone = 'muted';
    statusText = 'Checking move with Stockfish…';
  } else if (!isUserTurn) {
    statusTone = 'muted';
    statusText = 'Stockfish is thinking…';
  }

  return (
    <div className="epv" ref={rootRef}>
      <div className="epv-toolbar">
        <div className="epv-mode-tabs" role="tablist" aria-label="Engine mode">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'play'}
            className={mode === 'play' ? 'active' : undefined}
            onClick={() => handleModeChange('play')}
          >
            Play vs Stockfish
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'punish'}
            className={mode === 'punish' ? 'active' : undefined}
            onClick={() => handleModeChange('punish')}
          >
            Punish the Mistake
          </button>
        </div>

        <div className="epv-toolbar-controls">
          <div className="epv-side-toggle" role="group" aria-label="Play as">
            <button
              type="button"
              className={userColor === 'white' ? 'active' : undefined}
              onClick={() => handleColorChange('white')}
            >
              White
            </button>
            <button
              type="button"
              className={userColor === 'black' ? 'active' : undefined}
              onClick={() => handleColorChange('black')}
            >
              Black
            </button>
          </div>

          {mode === 'play' ? (
            <label className="epv-skill-label">
              <span>Skill</span>
              <select
                aria-label="Stockfish Skill Level"
                value={skillLevel}
                onChange={(e) => setSkillLevel(Number(e.target.value) as SkillLevel)}
              >
                {SKILL_LEVELS.map((lvl) => (
                  <option key={lvl} value={lvl}>
                    {SKILL_LABELS[lvl]}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <span className="epv-punish-badge" title="Stockfish analyzes and punishes mistakes at Skill 20">
              Engine: Skill 20 · ≥120 cp
            </span>
          )}

          {onExit && (
            <button type="button" onClick={onExit}>
              Back
            </button>
          )}
        </div>
      </div>

      <div className="epv-workspace">
        <div className="epv-board-stage">
          <EvalBar eval={displayedEval} orientation={orientation} analyzing={isEvalAnalyzing} />
          <div className="epv-board-wrap">
            <Chessboard options={boardOptions} />
          </div>
        </div>

        <aside className="epv-panel" aria-label="Engine game controls and moves">
          <header className="epv-head">
            <div className="epv-tags">
              <span className="epv-tag">
                <span className={`epv-swatch is-${userColor}`} aria-hidden />
                {`You: ${userColor === 'white' ? 'White' : 'Black'}`}
              </span>
              {mode === 'play' ? (
                <span className="epv-tag is-engine" aria-label={`Stockfish level ${skillLevel}`}>
                  Stockfish Lv <span className="led">{skillLevel}</span>
                </span>
              ) : (
                <span className="epv-tag">Punish mode</span>
              )}
              {named && <span className="epv-eco">{named.eco}</span>}
            </div>
            <h2 className="epv-opening-name">
              {named ? named.name : moves.length === 0 ? 'Starting position' : 'Out of opening book'}
            </h2>
          </header>

          <div className={`epv-status tone-${statusTone}`} role="status" aria-live="polite">
            {statusTone === 'neutral' && <span className={`epv-swatch is-${userColor}`} aria-hidden />}
            <span>{statusText}</span>
          </div>

          {activeMistake && (
            <div className="epv-mistake-card" role="alert">
              <div className="epv-mistake-title">Mistake!</div>
              <p className="epv-mistake-detail">
                <span className="epv-mistake-san">{activeMistake.playedSan}</span>{' '}
                {activeMistake.cpDrop !== null
                  ? `lost ${activeMistake.cpDrop} cp`
                  : activeMistake.reason}
                .
                {activeMistake.bestMoveSan && (
                  <>
                    {' '}
                    Best was <strong className="mono">{activeMistake.bestMoveSan}</strong>.
                  </>
                )}
              </p>
              <p className="epv-mistake-sub muted">{activeMistake.reason}</p>
              <div className="epv-mistake-actions">
                <button type="button" className="primary" onClick={handleUndoAndRetry}>
                  Undo &amp; retry
                </button>
                <button type="button" onClick={handlePlayOn}>
                  Play on
                </button>
              </div>
            </div>
          )}

          <MoveHistory moves={moves} listRef={movesRef} />

          <div className="epv-actions">
            <button
              type="button"
              onClick={() => setOrientation((o) => (o === 'white' ? 'black' : 'white'))}
            >
              Flip
            </button>
            <button type="button" onClick={handleUndo} disabled={!canUndo}>
              Undo
            </button>
            <button type="button" onClick={handleReset}>
              Reset
            </button>
          </div>
        </aside>
      </div>
    </div>
  );
}

function MoveHistory({
  moves,
  listRef,
}: {
  moves: readonly string[];
  listRef: RefObject<HTMLOListElement | null>;
}) {
  if (moves.length === 0) {
    return <p className="epv-moves epv-moves-empty muted">No moves yet</p>;
  }
  const rows: { num: number; white: string; black?: string }[] = [];
  for (let i = 0; i < moves.length; i += 2) {
    rows.push({ num: i / 2 + 1, white: moves[i], black: moves[i + 1] });
  }
  const lastIndex = moves.length - 1;
  return (
    <ol className="epv-moves" ref={listRef} aria-label="Move list">
      {rows.map((r, i) => {
        const whiteIdx = i * 2;
        const blackIdx = i * 2 + 1;
        return (
          <li key={r.num}>
            <span className="epv-move-num">{r.num}.</span>
            <span className={whiteIdx === lastIndex ? 'epv-move is-last' : 'epv-move'}>{r.white}</span>
            {r.black ? (
              <span className={blackIdx === lastIndex ? 'epv-move is-last' : 'epv-move'}>{r.black}</span>
            ) : (
              <span />
            )}
          </li>
        );
      })}
    </ol>
  );
}

/** Resolved value of a CSS custom property on `ref` (SVG arrow colours cannot use var()). */
function useCssVar(ref: RefObject<HTMLElement | null>, name: string, fallback: string): string {
  const [value, setValue] = useState(fallback);
  useLayoutEffect(() => {
    const read = () => {
      const el = ref.current;
      const v = el ? getComputedStyle(el).getPropertyValue(name).trim() : '';
      setValue(v || fallback);
    };
    read();
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    media.addEventListener('change', read);
    return () => media.removeEventListener('change', read);
  }, [ref, name, fallback]);
  return value;
}
