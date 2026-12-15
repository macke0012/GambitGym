import { memo, useState } from 'react';
import type { MoveStat, PositionStats } from '../../types';
import { useExplorerSettings } from '../../lib/settings';
import {
  formatCompact,
  formatShare,
  formatTotal,
  movePrefix,
  resultPercents,
  statsSourceLabel,
} from './format';
import './ExplorerStats.css';

const DEFAULT_LIMIT = 8;
const SKELETON_ROWS = 6;
/** Result-bar segments narrower than this (in %) don't print their number. */
const BAR_LABEL_MIN = 15;

export interface ExplorerStatsProps {
  stats: PositionStats | null;
  /** A request for the current position is in flight. The last settled stats stay on screen, dimmed. */
  loading: boolean;
  /** Plies played before the position, for the move numbers ("3." / "3…"). */
  ply: number;
  /** Pointer or focus on a row (null when it leaves), e.g. to draw the move on a board. */
  onHover?: (move: MoveStat | null) => void;
  /** Click on a pickable row. */
  onPick?: (move: MoveStat) => void;
  /**
   * Tooltip of a row that can be picked; undefined for rows that can't (they get no click affordance).
   * Without it every row is pickable when `onPick` is set.
   */
  pickHint?: (move: MoveStat) => string | undefined;
  /** Rows shown before "Show all N". */
  limit?: number;
}

interface Settled {
  stats: PositionStats;
  ply: number;
}

/** Move statistics for one position: source and total, then one row per move with games, share and results. */
const ExplorerStats = memo(function ExplorerStats({
  stats,
  loading,
  ply,
  onHover,
  onPick,
  pickHint,
  limit = DEFAULT_LIMIT,
}: ExplorerStatsProps) {
  const [settings] = useExplorerSettings();
  const [showAll, setShowAll] = useState(false);

  // While the next position loads, keep the last settled numbers on screen (dimmed, inert) instead of
  // collapsing to a skeleton on every step through a line. (Stored during render, React's pattern for
  // remembering earlier props; `stats` keeps its identity between renders, so this settles at once.)
  const [settled, setSettled] = useState<Settled | null>(null);
  const fresh = !loading && stats !== null;
  if (fresh && (settled === null || settled.stats !== stats || settled.ply !== ply)) setSettled({ stats, ply });
  const view: Settled | null = fresh ? { stats, ply } : settled;
  const stale = !fresh;

  if (!view) {
    return (
      <div className="exs" aria-busy="true">
        <div className="exs-head">
          <span className="exs-source">{statsSourceLabel(settings.source, settings)}</span>
          <span className="exs-skel exs-skel-total" />
        </div>
        <ul className="exs-list" aria-label="Loading move statistics">
          <Legend book={false} />
          {Array.from({ length: SKELETON_ROWS }, (_, i) => (
            <li key={i} className="exs-skel-row" aria-hidden="true">
              <span className="exs-skel exs-skel-san" />
              <span className="exs-skel exs-skel-num" />
              <span className="exs-skel exs-skel-num" />
              <span className="exs-skel exs-skel-bar" />
            </li>
          ))}
        </ul>
      </div>
    );
  }

  const { stats: shown, ply: shownPly } = view;
  const book = shown.source === 'book';
  const moves = showAll ? shown.moves : shown.moves.slice(0, limit);
  const hidden = shown.moves.length - limit;
  const prefix = movePrefix(shownPly);
  const hover = (move: MoveStat | null) => {
    if (!stale) onHover?.(move);
  };

  return (
    <div className={stale ? 'exs is-stale' : 'exs'} aria-busy={stale}>
      <div className="exs-head">
        <span className="exs-source">{statsSourceLabel(shown.source, settings)}</span>
        {shown.moves.length > 0 && <span className="exs-total">{formatTotal(shown.total, shown.source)}</span>}
      </div>
      {shown.notice && <p className="exs-notice">{shown.notice}</p>}

      {shown.moves.length === 0 ? (
        <p className="exs-empty">
          {book ? 'Out of book: no named line continues from here.' : 'No games in this database'}
        </p>
      ) : (
        <>
          <ul className="exs-list" aria-label="Moves played from this position" onMouseLeave={() => hover(null)}>
            <Legend book={book} />
            {moves.map((move) => {
              const hint = onPick ? (pickHint ? pickHint(move) : '') : undefined;
              const pickable = !stale && hint !== undefined;
              const name = move.opening?.name;
              return (
                <li key={move.uci}>
                  <button
                    type="button"
                    className={pickable ? 'exs-row is-pickable' : 'exs-row'}
                    aria-disabled={pickable ? undefined : true}
                    aria-label={rowLabel(move, prefix, book)}
                    title={hint || (move.opening ? `${move.opening.eco} ${move.opening.name}` : undefined)}
                    tabIndex={stale ? -1 : undefined}
                    onMouseEnter={() => hover(move)}
                    onFocus={() => hover(move)}
                    onBlur={() => hover(null)}
                    onClick={() => {
                      if (pickable) onPick?.(move);
                    }}
                  >
                    <span className="exs-san">
                      <span className="exs-no">{prefix}</span> {move.san}
                    </span>
                    <span className="exs-games">{formatCompact(move.games)}</span>
                    <span className="exs-share">{formatShare(move.share)}</span>
                    {book ? (
                      <span className="exs-name is-inline">{name}</span>
                    ) : (
                      <>
                        <ResultBar white={move.white} draws={move.draws} black={move.black} />
                        {name && <span className="exs-name">{name}</span>}
                      </>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
          {hidden > 0 && (
            <button type="button" className="exs-more" onClick={() => setShowAll((v) => !v)}>
              {showAll ? `Show top ${limit}` : `Show all ${shown.moves.length}`}
            </button>
          )}
        </>
      )}
    </div>
  );
});

export default ExplorerStats;

function Legend({ book }: { book: boolean }) {
  return (
    <li className="exs-legend" aria-hidden="true">
      <span>Move</span>
      <span className="exs-legend-num">{book ? 'Lines' : 'Games'}</span>
      <span className="exs-legend-num">Share</span>
      <span>{book ? 'Opening' : 'White · Draw · Black'}</span>
    </li>
  );
}

function ResultBar({ white, draws, black }: { white: number; draws: number; black: number }) {
  const [w, d, b] = resultPercents(white, draws, black);
  if (w + d + b === 0) return <span className="exs-bar is-empty" />;
  return (
    <span className="exs-bar" title={`White wins ${w}% · Draws ${d}% · Black wins ${b}%`}>
      <Segment kind="w" pct={w} />
      <Segment kind="d" pct={d} />
      <Segment kind="b" pct={b} />
    </span>
  );
}

function Segment({ kind, pct }: { kind: 'w' | 'd' | 'b'; pct: number }) {
  if (pct === 0) return null;
  return (
    <span className={`exs-seg is-${kind}`} style={{ flexBasis: `${pct}%` }}>
      {pct >= BAR_LABEL_MIN ? pct : ''}
    </span>
  );
}

/** What a screen reader announces for a row. */
function rowLabel(move: MoveStat, prefix: string, book: boolean): string {
  const parts = [`${prefix} ${move.san}`];
  if (book) {
    parts.push(`${move.games} named ${move.games === 1 ? 'line' : 'lines'}, ${formatShare(move.share)}`);
  } else {
    parts.push(`${move.games.toLocaleString('en')} ${move.games === 1 ? 'game' : 'games'}, ${formatShare(move.share)}`);
    const [w, d, b] = resultPercents(move.white, move.draws, move.black);
    if (w + d + b > 0) parts.push(`White wins ${w}%, draws ${d}%, Black wins ${b}%`);
  }
  if (move.opening) parts.push(move.opening.name);
  return parts.join('; ');
}
