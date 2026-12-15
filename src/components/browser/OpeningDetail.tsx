import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type Ref,
} from 'react';
import { Chessboard, defaultArrowOptions, type Arrow, type ChessboardOptions } from 'react-chessboard';
import type { Color, DrillMode, MoveStat, Opening, OpeningIndex, PositionStats } from '../../types';
import { usePositionStats } from '../../lib/explorer';
import ExplorerStats from '../explorer/ExplorerStats';
import { resultPercents, uciSquares } from '../explorer/format';
import { buildPreviewLine, moveLabel, openingAfterMove } from './helpers';
import OpeningLines from './OpeningLines';
import StepIcon from '../StepIcon';

const LIGHT_SQUARE: CSSProperties = { backgroundColor: 'var(--sq-light)' };
const DARK_SQUARE: CSSProperties = { backgroundColor: 'var(--sq-dark)' };
const LIGHT_NOTATION: CSSProperties = { color: 'var(--sq-dark)' };
const DARK_NOTATION: CSSProperties = { color: 'var(--sq-light)' };
const LAST_MOVE: CSSProperties = { backgroundColor: 'color-mix(in srgb, var(--led) 46%, transparent)' };
const BOARD_STYLE: CSSProperties = { borderRadius: 4 };

export interface OpeningDetailProps {
  index: OpeningIndex;
  opening: Opening | null;
  color: Color;
  mode: DrillMode;
  onSelect: (opening: Opening) => void;
  onColorChange: (color: Color) => void;
  onModeChange: (mode: DrillMode) => void;
  onTrain: () => void;
  onRepVariations?: () => void;
  panelRef?: Ref<HTMLElement>;
}

/** Right column: the selected opening (or a welcome when nothing is selected). */
const OpeningDetail = memo(function OpeningDetail(props: OpeningDetailProps) {
  if (!props.opening) {
    return (
      <section className="ob-detail ob-welcome" ref={props.panelRef} tabIndex={-1}>
        <div className="ob-welcome-icon" aria-hidden>
          ♞
        </div>
        <h2>Learn your openings by playing them</h2>
        <p>
          Find an opening on the left by name, ECO code or moves, or browse the ECO volumes. Preview its line
          here, then drill it from White’s or Black’s side until the moves come without thinking.
        </p>
      </section>
    );
  }
  return <SelectedOpening {...props} opening={props.opening} />;
});

export default OpeningDetail;

function isTextField(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target.tagName === 'INPUT' ||
    target.tagName === 'TEXTAREA' ||
    target.tagName === 'SELECT'
  );
}

function SelectedOpening({
  index,
  opening,
  color,
  mode,
  onSelect,
  onColorChange,
  onModeChange,
  onTrain,
  onRepVariations,
  panelRef,
}: OpeningDetailProps & { opening: Opening }) {
  const line = useMemo(() => buildPreviewLine(opening.moves), [opening]);
  const last = line.moves.length;

  // The stepper position belongs to one opening: a new selection starts again at its final position.
  const [step, setStep] = useState({ id: opening.id, ply: last });
  const ply = step.id === opening.id ? Math.min(step.ply, last) : last;
  const goTo = useCallback(
    (target: number | ((current: number) => number)) =>
      setStep((prev) => {
        const current = prev.id === opening.id ? Math.min(prev.ply, last) : last;
        const next = typeof target === 'function' ? target(current) : target;
        return { id: opening.id, ply: Math.max(0, Math.min(last, next)) };
      }),
    [opening.id, last],
  );

  // ←/→ step through the line, unless the user is typing (e.g. in the search box).
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (isTextField(e.target)) return;
      if (e.key === 'ArrowLeft') goTo((p) => p - 1);
      else if (e.key === 'ArrowRight') goTo((p) => p + 1);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [goTo]);

  // Explorer statistics follow the position shown on the board (the hook drops stale requests while stepping).
  const fen = line.fens[ply];
  const { stats, loading } = usePositionStats(fen, index);

  // The named opening each listed move leads to; only those rows can be clicked.
  const targets = useMemo(() => {
    const map = new Map<string, Opening>();
    if (!stats || loading) return map;
    const played = line.moves.slice(0, ply).map((m) => m.san);
    for (const move of stats.moves) {
      const target = openingAfterMove(index, fen, played, move.san);
      if (target) map.set(move.uci, target);
    }
    return map;
  }, [index, stats, loading, line, ply, fen]);

  const pickHint = useCallback(
    (move: MoveStat) => {
      const target = targets.get(move.uci);
      if (!target) return undefined;
      return target.id === opening.id
        ? `${target.eco} ${target.name}: go to the end of this line`
        : `Open ${target.eco} ${target.name}`;
    },
    [targets, opening.id],
  );

  const pickMove = useCallback(
    (move: MoveStat) => {
      const target = targets.get(move.uci);
      if (!target) return;
      if (target.id === opening.id) goTo(last);
      else onSelect(target);
    },
    [targets, opening.id, goTo, last, onSelect],
  );

  // Hovering (or focusing) a move draws it as an arrow on the board, for the position it belongs to.
  const [hover, setHover] = useState<{ fen: string; uci: string } | null>(null);
  const hoverMove = useCallback((move: MoveStat | null) => setHover(move ? { fen, uci: move.uci } : null), [fen]);
  const hoveredUci = hover?.fen === fen ? hover.uci : null;
  const arrows = useMemo<Arrow[]>(() => {
    const squares = hoveredUci ? uciSquares(hoveredUci) : undefined;
    return squares
      ? [{ startSquare: squares.from, endSquare: squares.to, color: defaultArrowOptions.colors.default }]
      : [];
  }, [hoveredUci]);

  const squareStyles = useMemo(() => {
    const styles: Record<string, CSSProperties> = {};
    const move = ply > 0 ? line.moves[ply - 1] : undefined;
    if (move) {
      styles[move.from] = LAST_MOVE;
      styles[move.to] = LAST_MOVE;
    }
    return styles;
  }, [line, ply]);

  const boardOptions = useMemo<ChessboardOptions>(
    () => ({
      id: 'opening-preview',
      position: line.fens[ply],
      boardOrientation: color,
      allowDragging: false,
      allowDrawingArrows: false,
      arrows,
      squareStyles,
      boardStyle: BOARD_STYLE,
      lightSquareStyle: LIGHT_SQUARE,
      darkSquareStyle: DARK_SQUARE,
      lightSquareNotationStyle: LIGHT_NOTATION,
      darkSquareNotationStyle: DARK_NOTATION,
      animationDurationInMs: 150,
    }),
    [line, ply, color, arrows, squareStyles],
  );

  // Enter starts training when focus is on the panel itself or on one of the train toggles.
  const onPanelKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== 'Enter' || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const target = e.target as HTMLElement;
    if (target === e.currentTarget || target.dataset.enterStarts !== undefined) {
      e.preventDefault();
      onTrain();
    }
  };

  const moveCount = Math.ceil(opening.moves.length / 2);
  const currentMove = ply > 0 ? line.moves[ply - 1] : undefined;

  return (
    <section
      className="ob-detail"
      ref={panelRef}
      tabIndex={-1}
      onKeyDown={onPanelKeyDown}
      aria-label={`${opening.name} (${opening.eco})`}
    >
      <header className="ob-detail-head">
        <div className="ob-detail-title">
          <h2>{opening.variation ?? opening.family}</h2>
          {opening.variation && <p className="ob-family-line">{opening.family}</p>}
        </div>
        <span className="ob-eco ob-eco-lg" title="ECO code">
          {opening.eco}
        </span>
      </header>

      <div className="ob-detail-body">
        <div className="ob-board-col">
          <ResultBoard stats={stats} color={color} />
          <div className="ob-board">
            <Chessboard options={boardOptions} />
          </div>

          <div className="ob-stepper" role="group" aria-label="Step through the line">
            <button type="button" onClick={() => goTo(0)} disabled={ply === 0} aria-label="Start position" title="Start position">
              <StepIcon kind="first" />
            </button>
            <button type="button" onClick={() => goTo((p) => p - 1)} disabled={ply === 0} aria-label="Previous move" title="Previous move (←)">
              <StepIcon kind="prev" />
            </button>
            <span className="ob-ply" aria-live="polite">
              {currentMove ? moveLabel(ply - 1, currentMove.san) : 'Start'}
              <span className="ob-ply-count">
                {' '}
                · {ply}/{last}
              </span>
            </span>
            <button type="button" onClick={() => goTo((p) => p + 1)} disabled={ply === last} aria-label="Next move" title="Next move (→)">
              <StepIcon kind="next" />
            </button>
            <button type="button" onClick={() => goTo(last)} disabled={ply === last} aria-label="Final position" title="Final position">
              <StepIcon kind="last" />
            </button>
          </div>

          <ol className="ob-moves" aria-label="Moves">
            {line.moves.map((move, i) =>
              i % 2 === 0 ? (
                <li key={i}>
                  <span className="ob-move-no">{i / 2 + 1}.</span>
                  <MoveButton san={move.san} ply={i + 1} current={ply} onClick={goTo} />
                  {line.moves[i + 1] && (
                    <MoveButton san={line.moves[i + 1].san} ply={i + 2} current={ply} onClick={goTo} />
                  )}
                </li>
              ) : null,
            )}
          </ol>
          {last < opening.moves.length && (
            <p className="ob-warning">This line contains an illegal move after {formatPly(last)}; showing what could be played.</p>
          )}
        </div>

        <div className="ob-side">
          <section className="ob-train" aria-label="Train this opening">
            <div className="ob-field">
              <span className="ob-field-label">Play as</span>
              <div className="ob-segmented">
                {(['white', 'black'] as const).map((c) => (
                  <button
                    key={c}
                    type="button"
                    aria-pressed={color === c}
                    data-enter-starts=""
                    onClick={() => onColorChange(c)}
                  >
                    <span className={`ob-swatch is-${c}`} aria-hidden />
                    {c === 'white' ? 'White' : 'Black'}
                  </button>
                ))}
              </div>
            </div>

            <div className="ob-field">
              <span className="ob-field-label">Mode</span>
              <div className="ob-modes">
                <button
                  type="button"
                  className="ob-mode"
                  aria-pressed={mode === 'line'}
                  data-enter-starts=""
                  onClick={() => onModeChange('line')}
                >
                  <span className="ob-mode-title">Learn the line</span>
                  <span className="ob-mode-desc">
                    Play exactly this {moveCount}-move line, finding each of your moves from memory.
                  </span>
                </button>
                <button
                  type="button"
                  className="ob-mode"
                  aria-pressed={mode === 'explore'}
                  data-enter-starts=""
                  onClick={() => onModeChange('explore')}
                >
                  <span className="ob-mode-title">Explore</span>
                  <span className="ob-mode-desc">
                    Play this line, then keep going against moves people actually play. Any popular or book move
                    counts.
                  </span>
                </button>
              </div>
            </div>

            <button type="button" className="primary ob-start" onClick={onTrain}>
              Start training
            </button>
            <p className="ob-hint">or press Enter</p>
            {onRepVariations && (
              <button
                type="button"
                className="ob-rep-vars"
                onClick={onRepVariations}
                title="Crawl player statistics past this opening to build and drill all main lines and common variations"
              >
                Build &amp; rep all variations
              </button>
            )}
          </section>

          <OpeningLines index={index} opening={opening} color={color} />

          <section className="ob-explorer" aria-label="Moves played from this position">
            <ExplorerStats
              stats={stats}
              loading={loading}
              ply={ply}
              onHover={hoverMove}
              onPick={pickMove}
              pickHint={pickHint}
            />
          </section>
        </div>
      </div>
    </section>
  );
}

/**
 * The scoreboard over the board: how games from the shown position ended, lit as White / Draw / Black.
 * Book positions have no results, so the digits go dark.
 */
function ResultBoard({ stats, color }: { stats: PositionStats | null; color: Color }) {
  const has = !!stats && stats.source !== 'book' && stats.white + stats.draws + stats.black > 0;
  const [w, d, b] = has && stats ? resultPercents(stats.white, stats.draws, stats.black) : [0, 0, 0];
  const digits = (n: number) => (has ? `${n}%` : '––');
  const label = has
    ? `Results from this position: White wins ${w}%, draws ${d}%, Black wins ${b}%`
    : 'No game results for this position';
  return (
    <div className={has ? 'ob-score' : 'ob-score is-dark'} role="group" aria-label={label}>
      <div className={color === 'white' ? 'ob-score-side is-white is-you' : 'ob-score-side is-white'} aria-hidden>
        <span className="cond">White{color === 'white' ? ' · you' : ''}</span>
        <span key={digits(w)} className="led led-on">
          {digits(w)}
        </span>
      </div>
      <div className="ob-score-mid" aria-hidden>
        <span className="cond">Draw</span>
        <span key={digits(d)} className="led led-on">
          {digits(d)}
        </span>
      </div>
      <div className={color === 'black' ? 'ob-score-side is-black is-you' : 'ob-score-side is-black'} aria-hidden>
        <span key={digits(b)} className="led led-on">
          {digits(b)}
        </span>
        <span className="cond">Black{color === 'black' ? ' · you' : ''}</span>
      </div>
    </div>
  );
}

function formatPly(ply: number): string {
  return ply === 0 ? 'the start' : `move ${Math.ceil(ply / 2)}`;
}

function MoveButton({
  san,
  ply,
  current,
  onClick,
}: {
  san: string;
  ply: number;
  current: number;
  onClick: (ply: number) => void;
}) {
  const state = ply === current ? ' is-current' : ply > current ? ' is-ahead' : '';
  return (
    <button
      type="button"
      className={`ob-move${state}`}
      aria-current={ply === current ? 'step' : undefined}
      onClick={() => onClick(ply)}
    >
      {san}
    </button>
  );
}
