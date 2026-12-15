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
import type { OpeningIndex, SrsCardRecord } from '../../types';
import { formatMoves, START_FEN, toEpd } from '../../lib/chess-utils';
import { epdToFen, loadRepertoires, subscribeRepertoires } from '../../lib/repertoire';
import {
  getDueCards,
  getHeatmapDays,
  getStreakDays,
  loadReviewLog,
  loadSrsCards,
  previewIntervals,
  reviewSrsCard,
  subscribeSrs,
  syncCardsFromRepertoires,
} from '../../lib/srs';
import './ReviewView.css';

export interface ReviewViewProps {
  index: OpeningIndex;
  onOpenRepertoire?: () => void;
}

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

type Grade = 1 | 2 | 3 | 4;

interface Feedback {
  kind: 'correct' | 'wrong';
  text: string;
}

interface ActiveReviewCardProps {
  card: SrsCardRecord;
  index: OpeningIndex;
  nowMs: number;
  queueLabel: string;
  isPracticeAhead: boolean;
  onGrade: (cardId: string, grade: Grade) => void;
  onExitPracticeAhead?: () => void;
}

function ActiveReviewCard({
  card,
  index,
  nowMs,
  queueLabel,
  isPracticeAhead,
  onGrade,
  onExitPracticeAhead,
}: ActiveReviewCardProps) {
  const [solved, setSolved] = useState(false);
  const [hadMistake, setHadMistake] = useState(false);
  const [hintShown, setHintShown] = useState(false);
  const [selectedSquare, setSelectedSquare] = useState<string | null>(null);
  const [wrongSquare, setWrongSquare] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);

  const wrongTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (wrongTimerRef.current) clearTimeout(wrongTimerRef.current);
    };
  }, []);

  const setupState = useMemo(() => {
    let chess: Chess | null = null;
    let lastFrom: string | null = null;
    let lastTo: string | null = null;

    if (card.setupMoves.length > 0) {
      try {
        const probe = new Chess(START_FEN);
        for (const san of card.setupMoves) {
          const m = probe.move(san);
          lastFrom = m.from;
          lastTo = m.to;
        }
        if (toEpd(probe.fen()) === card.epd) {
          chess = probe;
        }
      } catch {
        chess = null;
      }
    }

    if (!chess) {
      chess = new Chess(epdToFen(card.epd));
      lastFrom = null;
      lastTo = null;
    }

    return {
      fen: chess.fen(),
      lastFrom,
      lastTo,
    };
  }, [card.epd, card.setupMoves]);

  const positionChess = useMemo(() => new Chess(setupState.fen), [setupState.fen]);

  const expectedMove = useMemo(() => {
    const probe = new Chess(setupState.fen);
    try {
      const m = probe.move(card.san);
      return {
        san: m.san,
        from: m.from,
        to: m.to,
        afterFen: probe.fen(),
      };
    } catch {
      return null;
    }
  }, [setupState.fen, card.san]);

  const intervals = useMemo(() => previewIntervals(card, new Date(nowMs)), [card, nowMs]);
  const opening = useMemo(() => index.nameFor(card.setupMoves), [index, card.setupMoves]);
  const setupNotation = useMemo(
    () => (card.setupMoves.length > 0 ? formatMoves(card.setupMoves) : 'Starting position'),
    [card.setupMoves],
  );

  const attemptMove = useCallback(
    (san: string, toSquare: string) => {
      if (solved) return false;
      if (san === card.san) {
        setSolved(true);
        setSelectedSquare(null);
        setHintShown(false);
        setWrongSquare(null);
        setFeedback({
          kind: 'correct',
          text: hadMistake ? `✓ ${san} — grade Again recommended` : `✓ ${san}`,
        });
        return true;
      }

      setHadMistake(true);
      setHintShown(true);
      setSelectedSquare(null);
      setWrongSquare(toSquare);
      if (wrongTimerRef.current) clearTimeout(wrongTimerRef.current);
      wrongTimerRef.current = setTimeout(() => setWrongSquare(null), 650);
      setFeedback({
        kind: 'wrong',
        text: `✗ ${san} — expected ${card.san}`,
      });
      return false;
    },
    [solved, card.san, hadMistake],
  );

  const handlePieceDrop = useCallback(
    ({ sourceSquare, targetSquare }: PieceDropHandlerArgs) => {
      if (solved || !targetSquare || sourceSquare === targetSquare) return false;
      const matches = positionChess
        .moves({ square: sourceSquare as Square, verbose: true })
        .filter((m) => m.to === targetSquare);
      if (matches.length === 0) return false;
      const legal = matches.find((m) => m.san === card.san) ?? matches[0];
      return attemptMove(legal.san, targetSquare);
    },
    [solved, positionChess, card.san, attemptMove],
  );

  const userCode = card.color === 'white' ? 'w' : 'b';

  const handleSquareClick = useCallback(
    ({ square }: SquareHandlerArgs) => {
      if (solved) return;
      if (selectedSquare) {
        if (selectedSquare === square) {
          setSelectedSquare(null);
          return;
        }
        const matches = positionChess
          .moves({ square: selectedSquare as Square, verbose: true })
          .filter((m) => m.to === square);
        if (matches.length > 0) {
          const legal = matches.find((m) => m.san === card.san) ?? matches[0];
          attemptMove(legal.san, square);
          return;
        }
      }
      const piece = positionChess.get(square as Square);
      if (piece && piece.color === userCode) {
        setSelectedSquare(square);
      } else {
        setSelectedSquare(null);
      }
    },
    [solved, selectedSquare, positionChess, card.san, userCode, attemptMove],
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.target instanceof HTMLElement && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;

      if (solved) {
        if (e.key === '1') {
          e.preventDefault();
          onGrade(card.id, 1);
        } else if (e.key === '2') {
          e.preventDefault();
          onGrade(card.id, 2);
        } else if (e.key === '3' || e.key === 'Enter') {
          e.preventDefault();
          onGrade(card.id, 3);
        } else if (e.key === '4') {
          e.preventDefault();
          onGrade(card.id, 4);
        }
      } else if (hadMistake && e.key === '1') {
        e.preventDefault();
        onGrade(card.id, 1);
      } else if (e.key.toLowerCase() === 'h') {
        e.preventDefault();
        setHintShown(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [solved, hadMistake, card.id, onGrade]);

  const squareStyles = useMemo(() => {
    const styles: Record<string, CSSProperties> = {};
    const lastFrom = solved && expectedMove ? expectedMove.from : setupState.lastFrom;
    const lastTo = solved && expectedMove ? expectedMove.to : setupState.lastTo;
    if (lastFrom && lastTo) {
      styles[lastFrom] = LAST_MOVE;
      styles[lastTo] = LAST_MOVE;
    }
    if (selectedSquare && !solved) {
      styles[selectedSquare] = SELECTED_SQ;
      const targets = positionChess.moves({ square: selectedSquare as Square, verbose: true });
      for (const t of targets) {
        styles[t.to] = t.captured ? CAPTURE_TARGET_SQ : TARGET_SQ;
      }
    }
    if (wrongSquare) {
      styles[wrongSquare] = WRONG_SQ;
    }
    return styles;
  }, [solved, expectedMove, setupState, selectedSquare, positionChess, wrongSquare]);

  const arrows = useMemo<Arrow[]>(() => {
    if (solved || !hintShown || !expectedMove) return [];
    return [{ startSquare: expectedMove.from, endSquare: expectedMove.to, color: 'rgba(183, 121, 31, 0.85)' }];
  }, [solved, hintShown, expectedMove]);

  const boardPosition = solved && expectedMove ? expectedMove.afterFen : setupState.fen;

  const boardOptions: ChessboardOptions = {
    id: 'review-board',
    position: boardPosition,
    boardOrientation: card.color,
    allowDragging: !solved,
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

  return (
    <div className="rv-grid">
      <div className="rv-board-col">
        <div className="rv-board-wrap">
          <Chessboard options={boardOptions} />
        </div>
        <div className="rv-board-actions">
          <button type="button" onClick={() => setHintShown(true)} disabled={solved || hintShown}>
            Hint (H)
          </button>
          {isPracticeAhead && onExitPracticeAhead && (
            <button type="button" className="rv-exit-practice" onClick={onExitPracticeAhead}>
              Exit practice ahead
            </button>
          )}
        </div>
      </div>

      <div className="rv-side">
        <section className="rv-card" aria-label="Active review card">
          <div className="rv-card-head">
            <div className="rv-rep-meta">
              <span className={`rv-color-dot ${card.color}`} aria-hidden />
              <strong>{card.repertoireName}</strong>
              <span className="muted">{`(${card.color})`}</span>
            </div>
            <span className="rv-queue-badge">{queueLabel}</span>
          </div>

          <div className="rv-opening">
            {opening ? (
              <>
                <span className="rv-eco">{opening.eco}</span>
                <span>{opening.name}</span>
              </>
            ) : (
              <span className="muted">Starting position</span>
            )}
          </div>

          <div className="rv-setup-box">
            <span className="rv-setup-label muted">Line</span>
            <span className="rv-setup-moves">{setupNotation}</span>
          </div>

          {feedback ? (
            <div className={`rv-banner ${feedback.kind}`} role="status">
              {feedback.text}
            </div>
          ) : (
            <div className="rv-banner neutral">
              {`Play your move as ${card.color === 'white' ? 'White' : 'Black'}.`}
            </div>
          )}

          {solved ? (
            <div className="rv-ratings" aria-label="Grade recall">
              <button
                type="button"
                className={`rv-rate-btn again ${hadMistake ? 'recommended' : ''}`}
                onClick={() => onGrade(card.id, 1)}
              >
                <span className="rv-rate-top">
                  <span>Again</span>
                  <kbd>1</kbd>
                </span>
                <span className="rv-rate-interval muted">{intervals[1]}</span>
              </button>
              <button type="button" className="rv-rate-btn hard" onClick={() => onGrade(card.id, 2)}>
                <span className="rv-rate-top">
                  <span>Hard</span>
                  <kbd>2</kbd>
                </span>
                <span className="rv-rate-interval muted">{intervals[2]}</span>
              </button>
              <button
                type="button"
                className={`rv-rate-btn good ${!hadMistake ? 'recommended' : ''}`}
                onClick={() => onGrade(card.id, 3)}
              >
                <span className="rv-rate-top">
                  <span>Good</span>
                  <kbd>3 / ↵</kbd>
                </span>
                <span className="rv-rate-interval muted">{intervals[3]}</span>
              </button>
              <button type="button" className="rv-rate-btn easy" onClick={() => onGrade(card.id, 4)}>
                <span className="rv-rate-top">
                  <span>Easy</span>
                  <kbd>4</kbd>
                </span>
                <span className="rv-rate-interval muted">{intervals[4]}</span>
              </button>
            </div>
          ) : (
            hadMistake && (
              <div className="rv-mistake-actions">
                <button
                  type="button"
                  className="rv-rate-btn again recommended"
                  onClick={() => onGrade(card.id, 1)}
                >
                  <span className="rv-rate-top">
                    <span>Again</span>
                    <kbd>1</kbd>
                  </span>
                  <span className="rv-rate-interval muted">{intervals[1]}</span>
                </button>
                <span className="muted rv-mistake-hint">
                  {`Grade Again (1) now, or play ${card.san} on the board first.`}
                </span>
              </div>
            )
          )}
        </section>
      </div>
    </div>
  );
}

export default function ReviewView({ index, onOpenRepertoire }: ReviewViewProps) {
  const [cards, setCards] = useState<Record<string, SrsCardRecord>>(() =>
    syncCardsFromRepertoires(loadRepertoires()),
  );
  const [reviewLog, setReviewLog] = useState<Record<string, number>>(() => loadReviewLog());
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [practiceQueueIds, setPracticeQueueIds] = useState<string[] | null>(null);
  const [practiceIndex, setPracticeIndex] = useState(0);

  const savingSelfRef = useRef(false);

  useEffect(() => {
    const unsubRep = subscribeRepertoires(() => {
      const synced = syncCardsFromRepertoires(loadRepertoires());
      setCards(synced);
      setNowMs(Date.now());
    });
    const unsubSrs = subscribeSrs(() => {
      if (savingSelfRef.current) return;
      setCards(loadSrsCards());
      setReviewLog(loadReviewLog());
      setNowMs(Date.now());
    });
    return () => {
      unsubRep();
      unsubSrs();
    };
  }, []);

  const allCards = useMemo(
    () => Object.values(cards).sort((a, b) => a.due - b.due || a.id.localeCompare(b.id)),
    [cards],
  );
  const dueCards = useMemo(() => getDueCards(cards, nowMs), [cards, nowMs]);
  const masteredCount = useMemo(
    () => allCards.filter((c) => c.reps >= 2 && c.stability >= 7).length,
    [allCards],
  );
  const streakDays = useMemo(() => getStreakDays(reviewLog), [reviewLog]);
  const heatmapDays = useMemo(() => getHeatmapDays(reviewLog, 12), [reviewLog]);
  const totalRecentReviews = useMemo(
    () => heatmapDays.reduce((sum, day) => sum + day.count, 0),
    [heatmapDays],
  );

  const practiceCards = useMemo(() => {
    if (practiceQueueIds === null) return [];
    return practiceQueueIds.map((id) => cards[id]).filter((c): c is SrsCardRecord => Boolean(c));
  }, [practiceQueueIds, cards]);

  const isPracticeAhead = practiceQueueIds !== null;
  const activeCard = isPracticeAhead ? (practiceCards[practiceIndex] ?? null) : (dueCards[0] ?? null);

  const handleGrade = useCallback(
    (cardId: string, grade: Grade) => {
      const now = new Date();
      savingSelfRef.current = true;
      const updated = reviewSrsCard(cardId, grade, now);
      savingSelfRef.current = false;
      if (updated) {
        setCards((prev) => ({ ...prev, [updated.id]: updated }));
      } else {
        setCards(loadSrsCards());
      }
      setReviewLog(loadReviewLog());
      setNowMs(now.getTime());

      if (practiceQueueIds !== null) {
        if (practiceIndex + 1 >= practiceCards.length) {
          setPracticeQueueIds(null);
          setPracticeIndex(0);
        } else {
          setPracticeIndex((i) => i + 1);
        }
      }
    },
    [practiceQueueIds, practiceIndex, practiceCards.length],
  );

  const handlePracticeAhead = useCallback(() => {
    if (allCards.length === 0) return;
    setPracticeQueueIds(allCards.map((c) => c.id));
    setPracticeIndex(0);
  }, [allCards]);

  const handleExitPracticeAhead = useCallback(() => {
    setPracticeQueueIds(null);
    setPracticeIndex(0);
  }, []);

  const queueLabel = isPracticeAhead
    ? `Practice ${practiceIndex + 1} / ${practiceCards.length}`
    : `${dueCards.length} due`;

  return (
    <div className="rv">
      <div className="rv-intro">
        <div className="rv-intro-main">
          <h2>Spaced Repetition Review</h2>
          <p className="muted">
            Every position in your saved repertoires where it’s your turn becomes a flashcard. Find the right move
            from memory and rate how easy it was — missed moves return soon, while mastered moves are spaced days or
            weeks apart.
          </p>
        </div>
        <details className="rv-how">
          <summary>How it works</summary>
          <ul>
            <li>
              <strong>Cards come from Repertoires:</strong> build or import lines in <em>Repertoire</em> (or click{' '}
              <em>Build &amp; rep all variations</em> on any opening) to populate flashcards automatically.
            </li>
            <li>
              <strong>FSRS scheduling:</strong> after playing the move, grade it <strong>Again (1)</strong>,{' '}
              <strong>Hard (2)</strong>, <strong>Good (3)</strong>, or <strong>Easy (4)</strong> based on recall.
            </li>
            <li>
              <strong>Train variations vs Review:</strong> <em>Train variations</em> drills full lines end-to-end;{' '}
              <em>Review</em> tests just the positions due today across all your repertoires.
            </li>
          </ul>
        </details>
      </div>

      <div className="rv-summary" aria-label="Review summary">
        <div className="rv-stat is-due">
          <span className="rv-stat-label cond">Due today</span>
          <strong key={dueCards.length} className="rv-stat-value led led-on">
            {dueCards.length}
          </strong>
        </div>
        <div className="rv-stat">
          <span className="rv-stat-label cond">Total cards</span>
          <strong className="rv-stat-value led">{allCards.length}</strong>
        </div>
        <div className="rv-stat">
          <span className="rv-stat-label cond">Mastered</span>
          <strong className="rv-stat-value led is-good">{masteredCount}</strong>
        </div>
        <div className="rv-stat">
          <span className="rv-stat-label cond">Streak</span>
          <strong className="rv-stat-value">
            <span className="led">{streakDays}</span>
            <span className="rv-stat-unit">{streakDays === 1 ? ' day' : ' days'}</span>
          </strong>
        </div>
      </div>

      {activeCard ? (
        <ActiveReviewCard
          key={`${isPracticeAhead ? `practice-${practiceIndex}` : 'due'}:${activeCard.id}`}
          card={activeCard}
          index={index}
          nowMs={nowMs}
          queueLabel={queueLabel}
          isPracticeAhead={isPracticeAhead}
          onGrade={handleGrade}
          onExitPracticeAhead={handleExitPracticeAhead}
        />
      ) : (
        <section className="rv-caught-up" aria-label="Review queue complete">
          <h2>{allCards.length === 0 ? 'No review cards yet' : 'All caught up!'}</h2>
          <p className="muted">
            {allCards.length === 0
              ? 'Cards are generated automatically from your Repertoires (one card for each position where it is your turn). Add moves or auto-build variations in a repertoire to start spaced repetition.'
              : `You have no cards due right now across ${allCards.length} ${
                  allCards.length === 1 ? 'card' : 'cards'
                }.`}
          </p>
          <div className="rv-caught-up-actions">
            {allCards.length > 0 && (
              <button type="button" className="primary" onClick={handlePracticeAhead}>
                Practice ahead
              </button>
            )}
            {onOpenRepertoire && (
              <button type="button" className={allCards.length === 0 ? 'primary' : ''} onClick={onOpenRepertoire}>
                Open Repertoire
              </button>
            )}
          </div>
        </section>
      )}

      <section className="rv-heatmap-card" aria-label="Progress Heatmap">
        <div className="rv-heatmap-head">
          <div>
            <h3>Progress Heatmap</h3>
            <span className="muted rv-heatmap-sub">
              {`${totalRecentReviews} ${totalRecentReviews === 1 ? 'review' : 'reviews'} in the last 12 weeks`}
            </span>
          </div>
          <div className="rv-heatmap-legend" aria-hidden="true">
            <span className="muted">Less</span>
            <span className="rv-hm-cell level-0" />
            <span className="rv-hm-cell level-1" />
            <span className="rv-hm-cell level-2" />
            <span className="rv-hm-cell level-3" />
            <span className="rv-hm-cell level-4" />
            <span className="muted">More</span>
          </div>
        </div>
        <div className="rv-heatmap-grid" role="grid" aria-label="12-week review activity">
          {heatmapDays.map((day) => (
            <div
              key={day.date}
              role="gridcell"
              className={`rv-hm-cell level-${day.level}`}
              title={`${day.date}: ${day.count} ${day.count === 1 ? 'review' : 'reviews'}`}
              aria-label={`${day.date}: ${day.count} ${day.count === 1 ? 'review' : 'reviews'}`}
            />
          ))}
        </div>
      </section>
    </div>
  );
}
