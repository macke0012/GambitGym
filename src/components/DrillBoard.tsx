// The drill: the board the trainee plays on against the book (and, past the line of an explore
// drill, against moves people actually play), plus the side panel. Owned by the drill agent.
import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, RefObject } from 'react';
import { Chessboard, defaultArrowOptions } from 'react-chessboard';
import type { Arrow, ChessboardOptions, PieceDropHandlerArgs, PieceHandlerArgs, SquareHandlerArgs } from 'react-chessboard';
import { RATING_BANDS, SPEEDS } from '../types';
import type { Color, DrillConfig, ExplorerSettings, MoveStat, OpeningIndex, PositionStats, RatingBand, Speed } from '../types';
import { toEpd } from '../lib/chess-utils';
import { usePositionStats } from '../lib/explorer';
import { useExplorerSettings } from '../lib/settings';
import {
  attemptMove,
  createDrill,
  expectedMoves,
  finishIfEnd,
  getProgress,
  isHintVisible,
  isTraineePiece,
  lastMove,
  legalTargets,
  needsStats,
  playOpponentMove,
  requestHint,
  restartDrill,
} from '../lib/trainer';
import type { AttemptResult, CandidateMove, DrillRules, DrillState, PlayedMove, StatsSource } from '../lib/trainer';
import './DrillBoard.css';

export interface DrillBoardProps {
  index: OpeningIndex;
  config: DrillConfig;
  /** Leave the drill and go back to the browser. */
  onExit: () => void;
  /** Optional: continue playing the current line against Stockfish. */
  onPlayEngine?: (moves: string[], color: Color) => void;
}

/** Minimum pause before the opponent replies, so it feels like someone is playing. */
const OPPONENT_DELAY_MS = 400;
const ANIMATION_MS = 250;
const MAX_HINT_ARROWS = 4;

// Static board styling. Colours come from CSS variables (index.css tokens, DrillBoard.css overlays).
const LIGHT_SQUARE: CSSProperties = { backgroundColor: 'var(--sq-light)' };
const DARK_SQUARE: CSSProperties = { backgroundColor: 'var(--sq-dark)' };
const LIGHT_NOTATION: CSSProperties = { color: 'var(--sq-dark)', fontWeight: 600 };
const DARK_NOTATION: CSSProperties = { color: 'var(--sq-light)', fontWeight: 600 };
const NOTATION_SIZE: CSSProperties = { fontSize: 'clamp(9px, 1.6vw, 12px)' };
const DROP_SQUARE: CSSProperties = { boxShadow: 'inset 0 0 0 3px var(--drill-drop)' };
const BOARD_STYLE: CSSProperties = { borderRadius: 'var(--radius)', boxShadow: 'var(--shadow)' };
const LAST_MOVE: CSSProperties = { backgroundColor: 'var(--drill-last-move)' };
const SELECTED: CSSProperties = { backgroundColor: 'var(--drill-selected)' };
const TARGET: CSSProperties = {
  backgroundImage: 'radial-gradient(circle, var(--drill-target) 0 17%, transparent 19%)',
};
const CAPTURE_TARGET: CSSProperties = {
  backgroundImage: 'radial-gradient(circle, transparent 0 66%, var(--drill-target) 68% 78%, transparent 80%)',
};
const ARROW_OPTIONS = { ...defaultArrowOptions, opacity: 0.8 };

interface Flash {
  square: string;
  /** Ply at which the wrong move was tried; the flash is dropped once the game moves on. */
  ply: number;
  /** Alternates the keyframes so repeated flashes on the same square restart the animation. */
  n: number;
}

export default function DrillBoard({ index, config, onExit, onPlayEngine }: DrillBoardProps) {
  const [drill, setDrill] = useState(() => createDrill(index, config));
  // Mirror of `drill` for event handlers and timers, so they never act on a stale state.
  const drillRef = useRef(drill);
  /** When the current drill state was committed (null before the first commit) — paces the opponent. */
  const committedAt = useRef<number | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [flash, setFlash] = useState<Flash | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const movesRef = useRef<HTMLOListElement>(null);
  const hintColor = useCssVar(rootRef, '--drill-hint', '#b7791f');
  const [settings] = useExplorerSettings();

  function commit(next: DrillState) {
    drillRef.current = next;
    committedAt.current = performance.now();
    setDrill(next);
  }

  // ---- Game statistics: only past the line of an explore drill ------------------------------

  const statsFen = needsStats(drill) ? drill.fen : null;
  const hook = usePositionStats(statsFen, index);
  /** Stats of the current position, once they are in (null while loading, and whenever none are needed). */
  const stats = useFreshStats(statsFen, hook.stats, hook.loading);
  const statsReady = statsFen === null || stats !== null;
  /** Stats to pass to the trainer for `s`: undefined = none needed; null = needed but not in yet. */
  const statsFor = (s: DrillState): PositionStats | undefined | null => {
    if (!needsStats(s)) return undefined;
    return stats && statsFen !== null && toEpd(statsFen) === toEpd(s.fen) ? stats : null;
  };

  // The latest stats seen, for the source badge and notice (kept while the next position loads).
  const [shownStats, setShownStats] = useState<PositionStats | null>(null);
  if (stats && stats !== shownStats) setShownStats(stats);

  // Past the line the stats may make this position the end: settle that while rendering, as soon as they're in.
  if (stats && needsStats(drill)) {
    const ended = finishIfEnd(drill, stats);
    if (ended !== drill) setDrill(ended);
  }
  // Keep the mirror in step with state set during render (commit() updates it eagerly for handlers).
  useLayoutEffect(() => {
    drillRef.current = drill;
  }, [drill]);

  // The opponent replies once its position's stats are in (past the line), and no sooner than
  // OPPONENT_DELAY_MS after the previous move.
  useEffect(() => {
    if (drill.phase !== 'opponent' || drillRef.current !== drill) return;
    const used = needsStats(drill) ? stats : undefined;
    if (used === null) return; // still loading
    const elapsed = committedAt.current === null ? 0 : performance.now() - committedAt.current;
    const id = window.setTimeout(() => {
      if (drillRef.current === drill) commit(playOpponentMove(drill, used));
    }, Math.max(0, OPPONENT_DELAY_MS - elapsed));
    return () => window.clearTimeout(id);
  }, [drill, stats]);

  // Keep the newest move in view.
  useEffect(() => {
    const el = movesRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [drill.history.length]);

  // ---- Actions --------------------------------------------------------------------------------

  const canMove = drill.phase === 'trainee' && statsReady;

  /** Returns true when the move was correct (and applied). */
  function tryTraineeMove(from: string, to: string): boolean {
    const current = drillRef.current;
    setSelected(null);
    const used = statsFor(current);
    if (used === null) return false; // the position's games aren't in yet
    const next = attemptMove(current, { from, to }, used);
    if (next === current) return false;
    commit(next);
    if (next.history.length > current.history.length) return true;
    if (next.mistakes > current.mistakes) {
      setFlash((f) => ({ square: to, ply: next.history.length, n: (f?.n ?? 0) + 1 }));
    }
    return false;
  }

  function restart() {
    commit(restartDrill(drillRef.current));
    setSelected(null);
    setFlash(null);
    setShownStats(null);
  }

  function showHint() {
    if (statsFor(drillRef.current) === null) return;
    commit(requestHint(drillRef.current));
  }

  function handlePieceDrop({ sourceSquare, targetSquare }: PieceDropHandlerArgs): boolean {
    if (!targetSquare) {
      setSelected(null);
      return false;
    }
    if (targetSquare === sourceSquare) return false; // picked up and put back: keep the selection
    return tryTraineeMove(sourceSquare, targetSquare);
  }

  function handlePieceDrag({ square }: PieceHandlerArgs) {
    if (square && isTraineePiece(drillRef.current, square)) setSelected(square);
  }

  function handleSquareClick({ square }: SquareHandlerArgs) {
    const current = drillRef.current;
    if (current.phase !== 'trainee' || statsFor(current) === null) {
      setSelected(null);
      return;
    }
    if (selected && selected !== square && legalTargets(current, selected).some((t) => t.square === square)) {
      tryTraineeMove(selected, square);
      return;
    }
    if (isTraineePiece(current, square)) {
      setSelected(selected === square ? null : square);
      return;
    }
    setSelected(null);
  }

  const onKeyDown = useEffectEvent((e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.repeat || e.defaultPrevented) return;
    const target = e.target as HTMLElement | null;
    if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      onExit();
    } else if (e.key.toLowerCase() === 'h') {
      e.preventDefault();
      showHint();
    } else if (e.key.toLowerCase() === 'r') {
      e.preventDefault();
      restart();
    }
  });
  useEffect(() => {
    const listener = (e: KeyboardEvent) => onKeyDown(e);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);

  // ---- Derived view data ------------------------------------------------------------------

  const sanHistory = useMemo(() => drill.history.map((m) => m.san), [drill.history]);
  const named = useMemo(() => index.nameFor(sanHistory), [index, sanHistory]);
  // Never fall back to the book while the position's stats are loading: that would hint the wrong moves.
  const hintMoves = useMemo(
    () => (needsStats(drill) && !stats ? [] : expectedMoves(drill, stats ?? undefined)),
    [drill, stats],
  );
  const hintVisible = isHintVisible(drill) && canMove;
  const progress = getProgress(drill);
  const complete = drill.phase === 'complete';
  const pastLine = config.mode === 'explore' && !progress.inLine;
  const status = describeStatus(drill, statsReady);
  const traineeCode = config.color === 'white' ? 'w' : 'b';

  const squareStyles = useMemo(() => {
    const styles: Record<string, CSSProperties> = {};
    const add = (square: string, style: CSSProperties) => {
      styles[square] = { ...styles[square], ...style };
    };
    const last = lastMove(drill);
    if (last) {
      add(last.from, LAST_MOVE);
      add(last.to, LAST_MOVE);
    }
    if (selected) {
      add(selected, SELECTED);
      for (const t of legalTargets(drill, selected)) add(t.square, t.capture ? CAPTURE_TARGET : TARGET);
    }
    if (flash && flash.ply === drill.history.length) {
      add(flash.square, { animation: `drill-flash-${flash.n % 2 ? 'a' : 'b'} 700ms ease-out` });
    }
    return styles;
  }, [drill, selected, flash]);

  const arrows: Arrow[] = hintVisible
    ? hintMoves.slice(0, MAX_HINT_ARROWS).map((m) => ({ startSquare: m.from, endSquare: m.to, color: hintColor }))
    : [];

  const boardOptions: ChessboardOptions = {
    id: 'drill-chessboard',
    position: drill.fen,
    boardOrientation: config.color,
    allowDragging: canMove,
    canDragPiece: ({ piece }) => piece.pieceType.startsWith(traineeCode),
    onPieceDrop: handlePieceDrop,
    onPieceDrag: handlePieceDrag,
    onSquareClick: handleSquareClick,
    squareStyles,
    arrows,
    arrowOptions: ARROW_OPTIONS,
    animationDurationInMs: ANIMATION_MS,
    lightSquareStyle: LIGHT_SQUARE,
    darkSquareStyle: DARK_SQUARE,
    lightSquareNotationStyle: LIGHT_NOTATION,
    darkSquareNotationStyle: DARK_NOTATION,
    alphaNotationStyle: NOTATION_SIZE,
    numericNotationStyle: NOTATION_SIZE,
    dropSquareStyle: DROP_SQUARE,
    boardStyle: BOARD_STYLE,
  };

  const hintText = hintVisible ? describeHint(hintMoves, needsStats(drill) ? stats?.source : undefined, drill.rules) : null;
  const statusDetail =
    drill.phase === 'trainee' && drill.lastResult?.kind === 'wrong' ? describeWrong(drill.lastResult, drill.rules) : null;

  const movesInLine = progress.traineeMovesInLine;
  const currentMove = complete ? movesInLine : Math.min(progress.traineeMoves + 1, movesInLine);
  const showLineProgress = !complete && progress.inLine && movesInLine > 0;
  const colorLabel = config.color === 'white' ? 'White' : 'Black';

  return (
    <div className="drill" ref={rootRef}>
      <div className="drill-board-col">
        <div className="drill-board">
          <Chessboard options={boardOptions} />
        </div>
      </div>

      <aside className="drill-panel" aria-label="Drill">
        <header className="drill-head">
          <div className="drill-tags">
            <span className="drill-tag">
              <span className={`drill-swatch is-${config.color}`} aria-hidden />
              {colorLabel}
            </span>
            <span
              className="drill-tag"
              title={
                config.mode === 'line'
                  ? 'Play exactly this line'
                  : 'Play this line, then keep going against the moves people actually play'
              }
            >
              {config.mode === 'line' ? 'Line drill' : 'Explore'}
            </span>
            {named && <span className="drill-eco">{named.eco}</span>}
          </div>
          <h2 className="drill-name">{named ? named.name : 'Starting position'}</h2>
          {named?.id !== config.opening.id && (
            <p className="drill-target muted">
              {config.mode === 'line' ? 'Line: ' : 'From: '}
              {config.opening.name} <span className="drill-target-eco">{config.opening.eco}</span>
            </p>
          )}
        </header>

        {complete ? (
          <Summary
            drill={drill}
            traineeMoves={progress.traineeMoves}
            reached={named ?? lastMove(drill)?.stat?.opening}
            onAgain={restart}
            onExit={onExit}
            onPlayEngine={onPlayEngine ? () => onPlayEngine(sanHistory, config.color) : undefined}
          />
        ) : (
          <>
            <div className={`drill-status tone-${status.tone}`} role="status" aria-live="polite">
              {status.tone === 'neutral' && <span className={`drill-swatch is-${config.color}`} aria-hidden />}
              {status.text}
            </div>
            {(statusDetail || hintText) && (
              <div className="drill-detail">
                {statusDetail && <p className="muted">{statusDetail}</p>}
                {hintText && <p className="drill-hint-text">{hintText}</p>}
              </div>
            )}
            {pastLine && <MoveFeedback history={drill.history} color={config.color} />}

            {showLineProgress && (
              <div className="drill-progress">
                <div className="drill-progress-label">
                  <span className="drill-count">
                    {config.mode === 'explore' && 'Main line · '}
                    Move <span className="led">{currentMove}</span> of {movesInLine}
                  </span>
                  <span className={drill.mistakes > 0 ? 'drill-count is-bad' : 'drill-count'}>
                    Mistakes{' '}
                    <span key={drill.mistakes} className="led led-on">
                      {drill.mistakes}
                    </span>
                  </span>
                </div>
                <div className="drill-progress-bar" aria-hidden>
                  <span style={{ width: `${(progress.ply / Math.max(1, progress.linePlies)) * 100}%` }} />
                </div>
              </div>
            )}
            {pastLine && (
              <div className="drill-progress-label">
                <span className="muted" title={`The drill stops after ${drill.rules.maxPlies} plies`}>
                  Past the line · move {Math.floor(progress.ply / 2) + 1}
                </span>
                <span className={drill.mistakes > 0 ? 'drill-count is-bad' : 'drill-count'}>
                  Mistakes{' '}
                  <span key={drill.mistakes} className="led led-on">
                    {drill.mistakes}
                  </span>
                </span>
              </div>
            )}
            {pastLine && shownStats && <SourceLine stats={shownStats} settings={settings} />}
          </>
        )}

        <MoveList history={drill.history} listRef={movesRef} />

        {!complete && (
          <div className="drill-actions">
            <button onClick={showHint} disabled={!canMove || hintVisible}>
              Hint <kbd>H</kbd>
            </button>
            <button onClick={restart}>
              Restart <kbd>R</kbd>
            </button>
            <button onClick={onExit}>
              Back to openings <kbd>Esc</kbd>
            </button>
          </div>
        )}
      </aside>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------

type Tone = 'neutral' | 'good' | 'bad' | 'muted';

function describeStatus(drill: DrillState, statsReady: boolean): { text: string; tone: Tone } {
  if (drill.phase === 'complete') {
    return { text: drill.endReason?.text ?? 'Drill complete', tone: 'good' };
  }
  const pastLine = needsStats(drill);
  const r = drill.lastResult;
  if (drill.phase === 'trainee') {
    if (!statsReady) return { text: 'Loading games…', tone: 'muted' };
    if (r?.kind === 'wrong') return { text: wrongHeadline(r), tone: 'bad' };
    return { text: 'Your move', tone: 'neutral' };
  }
  if (pastLine) {
    return r?.kind === 'correct'
      ? { text: 'Correct — opponent is thinking…', tone: 'good' }
      : { text: 'Opponent is thinking…', tone: 'muted' };
  }
  return r?.kind === 'correct' ? { text: 'Correct', tone: 'good' } : { text: 'Opponent to move…', tone: 'muted' };
}

type Wrong = Extract<AttemptResult, { kind: 'wrong' }>;

function wrongHeadline(r: Wrong): string {
  switch (r.reason) {
    case 'rare':
      return r.stat ? `Rare here: ${pct(r.stat.share)} of games` : 'Rare here';
    case 'not-played':
      return r.source === 'book' ? 'Not a book move here' : 'Not played in these games';
    default:
      return 'Not the book move — try again';
  }
}

function describeWrong(r: Wrong, rules: DrillRules): string {
  switch (r.reason) {
    case 'rare':
      return `${r.san} is below your ${pct(rules.minShare)} cut-off — try a more common move.`;
    case 'not-played':
      return `${r.san} — try again.`;
    default:
      return `${r.san} isn’t the book move here.`;
  }
}

function describeHint(moves: CandidateMove[], source: StatsSource | undefined, rules: DrillRules): string | null {
  if (moves.length === 0) return null;
  // Inside the line, or with book stats: names only (book "shares" are just counts of named lines).
  if (!source || source === 'book') {
    return moves.length === 1
      ? `Hint: play ${moves[0].san}`
      : `Book moves: ${moves.slice(0, 6).map((m) => m.san).join(', ')}`;
  }
  const label = (m: CandidateMove) => {
    if (!m.stat) return `${m.san} (book)`;
    const share = `${m.san} ${pct(m.stat.share)}`;
    return m.stat.share < rules.minShare ? `${share} (book)` : share;
  };
  const shown = moves.slice(0, MAX_HINT_ARROWS);
  return shown.length === 1 ? `Hint: play ${label(shown[0])}` : `Played here: ${shown.map(label).join(' · ')}`;
}

/** Share of games for a move, e.g. "46% of master games". */
function shareText(stat: MoveStat, source: StatsSource): string {
  return `${pct(stat.share)} of ${SOURCE_NOUN[source]}`;
}

const SOURCE_NOUN: Record<StatsSource, string> = {
  masters: 'master games',
  lichess: 'Lichess games',
  book: 'book lines',
};

/** Score of `color` in the games with this move: (wins + draws/2) / games. */
function scoreFor(stat: MoveStat, color: Color): number | null {
  if (!(stat.games > 0)) return null;
  const wins = color === 'white' ? stat.white : stat.black;
  return (wins + stat.draws / 2) / stat.games;
}

/** Percentage: "46%", "5%", "1.2%", "<0.1%". */
function pct(x: number): string {
  const v = x * 100;
  if (!Number.isFinite(v)) return '–';
  if (v > 0 && v < 0.1) return '<0.1%';
  if (v < 10) return `${Number(v.toFixed(1))}%`;
  return `${Math.round(v)}%`;
}

/** After each trainee move past the line: how often it is played and how it scores; then the reply's share. */
function MoveFeedback({ history, color }: { history: readonly PlayedMove[]; color: Color }) {
  const last = history[history.length - 1];
  const prev = history[history.length - 2];
  const mine = last?.by === 'trainee' ? last : last?.by === 'opponent' && prev?.by === 'trainee' ? prev : undefined;
  const reply = last?.by === 'opponent' ? last : undefined;

  const mineText = mine?.source ? describeOwnMove(mine, mine.source, color) : null;
  const replyText = reply?.source ? (reply.stat ? shareText(reply.stat, reply.source) : 'book move') : null;
  if (!mineText && !replyText) return null;

  return (
    <div className="drill-feedback">
      {mine && mineText && (
        <p className="drill-feedback-main">
          <span className="drill-feedback-san">{mine.san}</span> — {mineText}
        </p>
      )}
      {reply && replyText && (
        <p className="drill-feedback-reply muted">
          Reply <span className="drill-feedback-san">{reply.san}</span> — {replyText}
        </p>
      )}
    </div>
  );
}

function describeOwnMove(m: PlayedMove, source: StatsSource, color: Color): string {
  if (!m.stat) return source === 'book' ? 'book move' : 'book move, not in these games';
  const parts = [shareText(m.stat, source)];
  const score = source === 'book' ? null : scoreFor(m.stat, color);
  if (score !== null) parts.push(`${color === 'white' ? 'White' : 'Black'} scores ${pct(score)}`);
  return parts.join(' · ');
}

/** Where the numbers come from ("Masters", "Lichess 1600–2000 · blitz, rapid", "Book") and any notice. */
function SourceLine({ stats, settings }: { stats: PositionStats; settings: ExplorerSettings }) {
  return (
    <div className="drill-source">
      <span className="drill-source-badge">{sourceLabel(stats.source, settings)}</span>
      {stats.notice && (
        <span className="drill-notice muted" title={stats.notice}>
          {stats.notice}
        </span>
      )}
    </div>
  );
}

function sourceLabel(source: StatsSource, settings: ExplorerSettings): string {
  if (source === 'masters') return 'Masters';
  if (source === 'book') return 'Book';
  return `Lichess ${ratingsLabel(settings.ratings)} · ${speedsLabel(settings.speeds)}`;
}

function ratingsLabel(ratings: readonly RatingBand[]): string {
  const idx = [...new Set(ratings)]
    .map((r) => RATING_BANDS.indexOf(r))
    .filter((i) => i >= 0)
    .sort((a, b) => a - b);
  if (idx.length === 0 || idx.length === RATING_BANDS.length) return 'all ratings';
  const contiguous = idx.every((v, i) => i === 0 || v === idx[i - 1] + 1);
  const values = idx.map((i) => RATING_BANDS[i]);
  if (values.length === 1) return `${values[0]}`;
  return contiguous ? `${values[0]}–${values[values.length - 1]}` : values.join(', ');
}

const SPEED_LABEL: Record<Speed, string> = {
  ultraBullet: 'ultrabullet',
  bullet: 'bullet',
  blitz: 'blitz',
  rapid: 'rapid',
  classical: 'classical',
  correspondence: 'correspondence',
};

function speedsLabel(speeds: readonly Speed[]): string {
  const chosen = SPEEDS.filter((s) => speeds.includes(s));
  if (chosen.length === 0 || chosen.length === SPEEDS.length) return 'all speeds';
  return chosen.map((s) => SPEED_LABEL[s]).join(', ');
}

/**
 * `usePositionStats` may hand back the previous position's numbers for a render after the position
 * changes. Only trust a stats object that first showed up while this position was being asked for.
 */
function useFreshStats(fen: string | null, stats: PositionStats | null, loading: boolean): PositionStats | null {
  const [firstSeen] = useState(() => new WeakMap<PositionStats, string>());
  const key = fen === null ? '' : toEpd(fen);
  if (stats && !firstSeen.has(stats)) firstSeen.set(stats, key);
  return fen !== null && stats && !loading && firstSeen.get(stats) === key ? stats : null;
}

function MoveList({ history, listRef }: { history: readonly PlayedMove[]; listRef: RefObject<HTMLOListElement | null> }) {
  if (history.length === 0) {
    return <p className="drill-moves drill-moves-empty muted">No moves yet</p>;
  }
  const rows: { num: number; white: PlayedMove; black?: PlayedMove }[] = [];
  for (let i = 0; i < history.length; i += 2) {
    rows.push({ num: i / 2 + 1, white: history[i], black: history[i + 1] });
  }
  const lastIndex = history.length - 1;
  const cell = (m: PlayedMove | undefined, ply: number) => {
    if (!m) return <span />;
    const cls = ['drill-move', m.by === 'trainee' && 'is-trainee', ply === lastIndex && 'is-last', m.wrongTries > 0 && 'had-mistakes']
      .filter(Boolean)
      .join(' ');
    const title = m.wrongTries > 0 ? `${m.wrongTries} wrong ${m.wrongTries === 1 ? 'try' : 'tries'} before this move` : undefined;
    return (
      <span className={cls} title={title}>
        {m.san}
      </span>
    );
  };
  return (
    <ol className="drill-moves" ref={listRef} aria-label="Moves">
      {rows.map((r, i) => (
        <li key={r.num}>
          <span className="drill-move-num">{r.num}.</span>
          {cell(r.white, i * 2)}
          {cell(r.black, i * 2 + 1)}
        </li>
      ))}
    </ol>
  );
}

function Summary({
  drill,
  traineeMoves,
  reached,
  onAgain,
  onExit,
  onPlayEngine,
}: {
  drill: DrillState;
  traineeMoves: number;
  /** The most specific named opening reached. */
  reached?: { eco: string; name: string };
  onAgain: () => void;
  onExit: () => void;
  onPlayEngine?: () => void;
}) {
  const explore = drill.config.mode === 'explore';
  const clean = drill.mistakes === 0 && drill.hintsUsed === 0;
  const fullMoves = Math.ceil(drill.history.length / 2);
  return (
    <section className="drill-summary" role="status" aria-live="polite">
      <h3>{explore ? (drill.endReason?.text ?? 'End of theory') : 'Line complete'}</h3>
      {explore && (
        <p className="drill-reached">
          Reached{' '}
          {reached ? (
            <>
              <strong>{reached.name}</strong> <span className="drill-target-eco">{reached.eco}</span>
            </>
          ) : (
            'an unnamed position'
          )}{' '}
          <span className="muted">
            after {fullMoves} move{fullMoves === 1 ? '' : 's'}
          </span>
        </p>
      )}
      <p className="muted">
        {clean
          ? 'Clean run — every move found without help.'
          : explore
            ? 'Run it again — the opponent varies its replies.'
            : 'Run it again until it’s automatic.'}
      </p>
      <dl className="drill-stats">
        <div>
          <dt>Your moves</dt>
          <dd>{traineeMoves}</dd>
        </div>
        <div>
          <dt>Mistakes</dt>
          <dd className={drill.mistakes > 0 ? 'is-bad' : undefined}>{drill.mistakes}</dd>
        </div>
        <div>
          <dt>Hints</dt>
          <dd>{drill.hintsUsed}</dd>
        </div>
      </dl>
      <div className="drill-actions">
        <button className="primary" onClick={onAgain} autoFocus>
          Again <kbd>R</kbd>
        </button>
        {onPlayEngine && (
          <button onClick={onPlayEngine}>
            Play on vs Stockfish
          </button>
        )}
        <button onClick={onExit}>
          Back to openings <kbd>Esc</kbd>
        </button>
      </div>
    </section>
  );
}

/** Resolved value of a CSS custom property on `ref` (SVG arrow colours can't use var()). Follows dark mode. */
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
