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
import type { OpeningIndex, Repertoire } from '../../types';
import { START_FEN, toEpd } from '../../lib/chess-utils';
import type { RepertoireLine } from '../../lib/repertoire-builder';
import {
  loadStudyProgress,
  recordVariationResult,
  resetRepertoireProgress,
} from '../../lib/study-progress';
import './RepertoireTrainer.css';
import StepIcon from '../StepIcon';
import { RetryIcon, TickIcon } from '../Icons';

export interface RepertoireTrainerProps {
  index: OpeningIndex;
  repertoire: Repertoire;
  lines: RepertoireLine[];
  initialLine?: number;
  onExit: () => void;
  onEditRepertoire?: () => void;
}

const OPPONENT_DELAY_MS = 320;
const ANIMATION_MS = 220;

const LIGHT_SQUARE: CSSProperties = { backgroundColor: 'var(--sq-light)' };
const DARK_SQUARE: CSSProperties = { backgroundColor: 'var(--sq-dark)' };
const LIGHT_NOTATION: CSSProperties = { color: 'var(--sq-dark)', fontWeight: 600 };
const DARK_NOTATION: CSSProperties = { color: 'var(--sq-light)', fontWeight: 600 };
const LAST_MOVE: CSSProperties = { backgroundColor: 'rgba(224, 168, 74, 0.38)' };
const SELECTED_SQ: CSSProperties = { backgroundColor: 'rgba(47, 111, 79, 0.35)' };
const WRONG_SQ: CSSProperties = { backgroundColor: 'rgba(192, 57, 43, 0.55)' };
const TARGET_SQ: CSSProperties = {
  backgroundImage: 'radial-gradient(circle, rgba(47, 111, 79, 0.45) 0 18%, transparent 20%)',
};
const CAPTURE_TARGET_SQ: CSSProperties = {
  backgroundImage: 'radial-gradient(circle, transparent 0 66%, rgba(47, 111, 79, 0.45) 68% 78%, transparent 80%)',
};
const BOARD_STYLE: CSSProperties = { borderRadius: 'var(--radius)', boxShadow: 'var(--shadow)' };
const ARROW_OPTIONS = { ...defaultArrowOptions, opacity: 0.85 };

interface Feedback {
  kind: 'correct' | 'wrong' | 'alt';
  text: string;
}

export default function RepertoireTrainer({
  index,
  repertoire,
  lines,
  initialLine = 0,
  onExit,
  onEditRepertoire,
}: RepertoireTrainerProps) {
  const [masteredIds, setMasteredIds] = useState<Set<string>>(() => {
    const saved = loadStudyProgress()[repertoire.id]?.masteredLineIds ?? [];
    const valid = new Set(lines.map((l) => l.id));
    return new Set(saved.filter((id) => valid.has(id)));
  });
  const [queue, setQueue] = useState<number[]>(() => {
    const saved = new Set(loadStudyProgress()[repertoire.id]?.masteredLineIds ?? []);
    const start = Math.max(0, Math.min(initialLine, lines.length - 1));
    const ordered: number[] = [];
    for (let i = start; i < lines.length; i++) ordered.push(i);
    for (let i = 0; i < start; i++) ordered.push(i);
    if (initialLine === 0 && saved.size > 0 && saved.size < lines.length) {
      const unmastered = ordered.filter((idx) => !saved.has(lines[idx].id));
      const mastered = ordered.filter((idx) => saved.has(lines[idx].id));
      return [...unmastered, ...mastered];
    }
    return ordered;
  });
  const [queuePos, setQueuePos] = useState(0);
  const [retryIds, setRetryIds] = useState<Set<string>>(() => new Set());

  const currentLineIdx = queue[queuePos] ?? 0;
  const currentLine = lines[currentLineIdx];
  const sessionDone = queuePos >= queue.length;

  const [ply, setPly] = useState(() => currentLine?.startPly ?? 0);
  const [lineHadMistake, setLineHadMistake] = useState(false);
  const [hintShown, setHintShown] = useState(false);
  const [selectedSquare, setSelectedSquare] = useState<string | null>(null);
  const [wrongSquare, setWrongSquare] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);

  const wrongTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Replay current line up to `ply`
  const position = useMemo(() => {
    const chess = new Chess(START_FEN);
    let lastFrom: string | null = null;
    let lastTo: string | null = null;
    if (currentLine) {
      const limit = Math.min(ply, currentLine.moves.length);
      for (let i = 0; i < limit; i++) {
        const m = chess.move(currentLine.moves[i]);
        lastFrom = m.from;
        lastTo = m.to;
      }
    }
    const fen = chess.fen();
    const epd = toEpd(fen);
    const turnColor = chess.turn() === 'w' ? ('white' as const) : ('black' as const);
    return { chess, fen, epd, turnColor, lastFrom, lastTo };
  }, [currentLine, ply]);

  const isLineComplete = Boolean(currentLine && ply >= currentLine.moves.length);
  const isUserTurn = Boolean(currentLine && !sessionDone && !isLineComplete && position.turnColor === repertoire.color);
  const isOpponentTurn = Boolean(
    currentLine && !sessionDone && !isLineComplete && position.turnColor !== repertoire.color,
  );

  // Expected move details for the current ply
  const expectedMove = useMemo(() => {
    if (!currentLine || isLineComplete) return null;
    const expectedSan = currentLine.moves[ply];
    if (!expectedSan) return null;
    const probe = new Chess(position.fen);
    try {
      const m = probe.move(expectedSan);
      return { san: m.san, from: m.from, to: m.to };
    } catch {
      return null;
    }
  }, [currentLine, isLineComplete, ply, position.fen]);

  const completeCurrentLine = useCallback(
    (line: RepertoireLine, lineIdx: number, hadMistake: boolean) => {
      recordVariationResult(repertoire.id, line.id, !hadMistake);
      if (!hadMistake) {
        setMasteredIds((prev) => new Set(prev).add(line.id));
        setRetryIds((prev) => {
          const next = new Set(prev);
          next.delete(line.id);
          return next;
        });
      } else {
        setRetryIds((prev) => new Set(prev).add(line.id));
        setQueue((prev) => (prev.slice(queuePos + 1).includes(lineIdx) ? prev : [...prev, lineIdx]));
      }
    },
    [repertoire.id, queuePos],
  );

  // Auto-play opponent move in the line
  useEffect(() => {
    if (!isOpponentTurn || !currentLine) return;
    const timer = setTimeout(() => {
      setPly((p) => {
        const nextPly = p + 1;
        if (nextPly >= currentLine.moves.length) {
          completeCurrentLine(currentLine, currentLineIdx, lineHadMistake);
        }
        return nextPly;
      });
      setSelectedSquare(null);
      setHintShown(false);
    }, OPPONENT_DELAY_MS);
    return () => clearTimeout(timer);
  }, [isOpponentTurn, currentLine, lineHadMistake, currentLineIdx, completeCurrentLine]);

  const loadQueueIndex = useCallback(
    (nextPos: number, targetQueue?: number[]) => {
      const q = targetQueue ?? queue;
      const idx = q[nextPos];
      const line = idx !== undefined ? lines[idx] : undefined;
      setQueuePos(nextPos);
      setPly(line?.startPly ?? 0);
      setLineHadMistake(false);
      setHintShown(false);
      setSelectedSquare(null);
      setWrongSquare(null);
      setFeedback(null);
    },
    [queue, lines],
  );

  const advanceNextLine = useCallback(() => {
    loadQueueIndex(queuePos + 1);
  }, [loadQueueIndex, queuePos]);

  const restartCurrentLine = useCallback(() => {
    if (!currentLine) return;
    setPly(currentLine.startPly);
    setLineHadMistake(false);
    setHintShown(false);
    setSelectedSquare(null);
    setWrongSquare(null);
    setFeedback(null);
  }, [currentLine]);

  const restartAll = useCallback(() => {
    resetRepertoireProgress(repertoire.id);
    const fresh = lines.map((_, i) => i);
    setQueue(fresh);
    setMasteredIds(new Set());
    setRetryIds(new Set());
    loadQueueIndex(0, fresh);
  }, [repertoire.id, lines, loadQueueIndex]);

  const jumpToLine = useCallback(
    (lineIdx: number) => {
      const existingAhead = queue.indexOf(lineIdx, queuePos);
      if (existingAhead !== -1) {
        loadQueueIndex(existingAhead);
      } else {
        const nextQueue = [...queue.slice(0, queuePos), lineIdx, ...queue.slice(queuePos)];
        setQueue(nextQueue);
        loadQueueIndex(queuePos, nextQueue);
      }
    },
    [queue, queuePos, loadQueueIndex],
  );

  const attemptUserMove = useCallback(
    (san: string, toSquare: string) => {
      if (!isUserTurn || !currentLine || !expectedMove) return false;

      if (san === expectedMove.san) {
        const nextPly = ply + 1;
        setPly(nextPly);
        setSelectedSquare(null);
        setHintShown(false);
        setWrongSquare(null);
        setFeedback({ kind: 'correct', text: san });

        if (nextPly >= currentLine.moves.length) {
          completeCurrentLine(currentLine, currentLineIdx, lineHadMistake);
        }
        return true;
      }

      // Check if it's another saved repertoire move at this position
      const otherSaved = repertoire.nodes[position.epd]?.moves.some((m) => m.san === san);
      if (otherSaved) {
        setSelectedSquare(null);
        setHintShown(true);
        setFeedback({
          kind: 'alt',
          text: `${san} is in another variation — for this line, play ${expectedMove.san}`,
        });
        return false;
      }

      // Wrong move
      setLineHadMistake(true);
      setHintShown(true);
      setSelectedSquare(null);
      setWrongSquare(toSquare);
      if (wrongTimerRef.current) clearTimeout(wrongTimerRef.current);
      wrongTimerRef.current = setTimeout(() => setWrongSquare(null), 650);
      setFeedback({
        kind: 'wrong',
        text: `✗ ${san} — expected ${expectedMove.san}`,
      });
      return false;
    },
    [
      isUserTurn,
      currentLine,
      expectedMove,
      ply,
      lineHadMistake,
      completeCurrentLine,
      currentLineIdx,
      repertoire.nodes,
      position.epd,
    ],
  );

  const handlePieceDrop = useCallback(
    ({ sourceSquare, targetSquare }: PieceDropHandlerArgs) => {
      if (!isUserTurn || !targetSquare || sourceSquare === targetSquare) return false;
      const legal = position.chess
        .moves({ square: sourceSquare as Square, verbose: true })
        .find((m) => m.to === targetSquare);
      if (!legal) return false;
      return attemptUserMove(legal.san, targetSquare);
    },
    [isUserTurn, position.chess, attemptUserMove],
  );

  const handleSquareClick = useCallback(
    ({ square }: SquareHandlerArgs) => {
      if (!isUserTurn) return;
      if (selectedSquare) {
        if (selectedSquare === square) {
          setSelectedSquare(null);
          return;
        }
        const legal = position.chess
          .moves({ square: selectedSquare as Square, verbose: true })
          .find((m) => m.to === square);
        if (legal) {
          attemptUserMove(legal.san, square);
          return;
        }
      }
      const piece = position.chess.get(square as Square);
      const userCode = repertoire.color === 'white' ? 'w' : 'b';
      if (piece && piece.color === userCode) {
        setSelectedSquare(square);
      } else {
        setSelectedSquare(null);
      }
    },
    [isUserTurn, selectedSquare, position.chess, repertoire.color, attemptUserMove],
  );

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLElement && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        onExit();
      } else if (e.key.toLowerCase() === 'h' && isUserTurn) {
        e.preventDefault();
        setHintShown(true);
      } else if (e.key.toLowerCase() === 'r' && !sessionDone) {
        e.preventDefault();
        restartCurrentLine();
      } else if ((e.key === 'Enter' || e.key === ' ') && isLineComplete && !sessionDone) {
        e.preventDefault();
        advanceNextLine();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onExit, isUserTurn, sessionDone, isLineComplete, restartCurrentLine, advanceNextLine]);

  const squareStyles = useMemo(() => {
    const styles: Record<string, CSSProperties> = {};
    if (position.lastFrom && position.lastTo) {
      styles[position.lastFrom] = LAST_MOVE;
      styles[position.lastTo] = LAST_MOVE;
    }
    if (selectedSquare && isUserTurn) {
      styles[selectedSquare] = SELECTED_SQ;
      const targets = position.chess.moves({ square: selectedSquare as Square, verbose: true });
      for (const t of targets) {
        styles[t.to] = t.captured ? CAPTURE_TARGET_SQ : TARGET_SQ;
      }
    }
    if (wrongSquare) {
      styles[wrongSquare] = WRONG_SQ;
    }
    return styles;
  }, [position, selectedSquare, isUserTurn, wrongSquare]);

  const arrows = useMemo<Arrow[]>(() => {
    if (!hintShown || !expectedMove) return [];
    return [{ startSquare: expectedMove.from, endSquare: expectedMove.to, color: 'rgba(183, 121, 31, 0.85)' }];
  }, [hintShown, expectedMove]);

  const userCode = repertoire.color === 'white' ? 'w' : 'b';
  const boardOptions: ChessboardOptions = {
    id: 'repertoire-trainer-board',
    position: position.fen,
    boardOrientation: repertoire.color,
    allowDragging: isUserTurn,
    canDragPiece: ({ piece }) => piece.pieceType.startsWith(userCode),
    onPieceDrop: handlePieceDrop,
    onSquareClick: handleSquareClick,
    squareStyles,
    arrows,
    arrowOptions: ARROW_OPTIONS,
    animationDurationInMs: ANIMATION_MS,
    lightSquareStyle: LIGHT_SQUARE,
    darkSquareStyle: DARK_SQUARE,
    lightSquareNotationStyle: LIGHT_NOTATION,
    darkSquareNotationStyle: DARK_NOTATION,
    boardStyle: BOARD_STYLE,
  };

  const currentNote = repertoire.nodes[position.epd]?.note;
  const activeOpening = useMemo(
    () => (currentLine ? index.nameFor(currentLine.moves.slice(0, ply)) : undefined),
    [index, currentLine, ply],
  );
  const progressPct = lines.length > 0 ? Math.round((masteredIds.size / lines.length) * 100) : 0;

  return (
    <div className="rt">
      <div className="rt-top">
        <button type="button" onClick={onExit}>
          <StepIcon kind="prev" /> Back
        </button>
        <div className="rt-title-group">
          <strong>{repertoire.name}</strong>
          <span className="muted rt-tally">
            <span className="led">{masteredIds.size}</span> / {lines.length} variations mastered ({progressPct}%)
          </span>
        </div>
        <div className="rt-top-actions">
          {onEditRepertoire && (
            <button type="button" onClick={onEditRepertoire}>
              Edit in Repertoire
            </button>
          )}
        </div>
      </div>

      <div className="rt-progress-bar" aria-label={`Mastered ${masteredIds.size} of ${lines.length} variations`}>
        <div className="rt-progress-fill" style={{ width: `${progressPct}%` }} />
      </div>

      {sessionDone ? (
        <div className="rt-complete-card">
          <h2>All {lines.length} variations mastered!</h2>
          <p className="muted">
            You completed every line in <strong>{repertoire.name}</strong> cleanly.
          </p>
          <div className="rt-complete-actions">
            <button type="button" className="primary" onClick={restartAll}>
              Practice all again
            </button>
            {onEditRepertoire && (
              <button type="button" onClick={onEditRepertoire}>
                Open in Repertoire Builder
              </button>
            )}
            <button type="button" onClick={onExit}>
              Back
            </button>
          </div>
        </div>
      ) : (
        <div className="rt-grid">
          <div className="rt-board-col">
            <div className="rt-board-wrap">
              <Chessboard options={boardOptions} />
            </div>
            <div className="rt-board-actions">
              <button type="button" onClick={() => setHintShown(true)} disabled={!isUserTurn || hintShown}>
                Hint (H)
              </button>
              <button type="button" onClick={restartCurrentLine}>
                Restart line (R)
              </button>
              {isLineComplete && (
                <button type="button" className="primary rt-next-btn" onClick={advanceNextLine}>
                  Next variation <StepIcon kind="next" />
                </button>
              )}
            </div>
          </div>

          <aside className="rt-side">
            <div className="rt-card">
              <div className="rt-line-head">
                <span className="rt-line-badge">
                  Variation {queuePos + 1} of {queue.length}
                </span>
                <span className="muted rt-ply">
                  Ply <span className="led">{ply}</span>/{currentLine.moves.length}
                </span>
              </div>
              <h3 className="rt-opening-name">
                {activeOpening
                  ? `${activeOpening.eco} ${activeOpening.name}`
                  : currentLine.opening
                    ? `${currentLine.opening.eco} ${currentLine.opening.name}`
                    : 'Opening Variation'}
              </h3>

              <div className="rt-status-line">
                {isLineComplete ? (
                  <div className={`rt-banner ${lineHadMistake ? 'retry' : 'clean'}`}>
                    {lineHadMistake ? (
                      'Line complete with mistakes — queued for retry later.'
                    ) : (
                      <>
                        <TickIcon /> Line complete — clean run!
                      </>
                    )}
                  </div>
                ) : feedback ? (
                  <div className={`rt-banner ${feedback.kind}`}>
                    {feedback.kind === 'correct' && <TickIcon />} {feedback.text}
                  </div>
                ) : (
                  <div className="rt-banner neutral">
                    {isUserTurn
                      ? `Your turn (${repertoire.color === 'white' ? 'White' : 'Black'})`
                      : 'Opponent playing…'}
                  </div>
                )}
              </div>

              {currentNote && (
                <div className="rt-note-box">
                  <strong>Note:</strong> {currentNote}
                </div>
              )}

              <div className="rt-moves-box">
                {currentLine.moves.slice(0, ply).length === 0 ? (
                  <span className="muted">Starting position</span>
                ) : (
                  currentLine.moves
                    .slice(0, ply)
                    .map((san, i) => (i % 2 === 0 ? `${i / 2 + 1}. ${san}` : san))
                    .join(' ')
                )}
              </div>
            </div>

            <div className="rt-card rt-lines-card">
              <div className="rt-line-head">
                <h3>Variations ({lines.length})</h3>
                <button type="button" className="rt-mini-btn" onClick={restartAll}>
                  Reset session
                </button>
              </div>
              <ul className="rt-lines-list">
                {lines.map((line, i) => {
                  const isCurrent = i === currentLineIdx;
                  const isMastered = masteredIds.has(line.id);
                  const needsRetry = retryIds.has(line.id);
                  const preview = line.moves
                    .slice(line.startPly, line.startPly + 6)
                    .map((san, idx) => {
                      const absPly = line.startPly + idx;
                      return absPly % 2 === 0 ? `${absPly / 2 + 1}. ${san}` : `${idx === 0 ? `${Math.floor(absPly / 2) + 1}… ` : ''}${san}`;
                    })
                    .join(' ');
                  return (
                    <li key={line.id}>
                      <button
                        type="button"
                        className={`rt-line-item ${isCurrent ? 'current' : ''} ${isMastered ? 'mastered' : ''} ${needsRetry && !isMastered ? 'retry' : ''}`}
                        onClick={() => jumpToLine(i)}
                      >
                        <span className="rt-line-no led" aria-hidden>
                          {String(i + 1).padStart(2, '0')}
                        </span>
                        <span className="rt-line-info">
                          <span className="rt-line-moves">
                            {preview}
                            {line.moves.length > line.startPly + 6 ? ' …' : ''}
                          </span>
                          {line.opening && (
                            <span className="rt-line-op muted">
                              {line.opening.eco} {line.opening.name}
                            </span>
                          )}
                        </span>
                        <span className="rt-line-state">
                          {isMastered ? (
                            <>
                              <TickIcon /> mastered
                            </>
                          ) : needsRetry ? (
                            <>
                              <RetryIcon /> retry
                            </>
                          ) : isCurrent ? (
                            'now'
                          ) : null}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
