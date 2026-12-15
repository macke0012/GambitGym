import { useId, useState } from 'react';
import type { Color, ReviewedMove } from '../../types';
import { formatEval } from '../../lib/engine';
import { TIER_META } from '../../lib/game-review';

export interface EvalGraphProps {
  moves: ReviewedMove[];
  currentPly: number;
  userColor: Color;
  onSelectPly: (ply: number) => void;
}

const WIDTH = 520;
const HEIGHT = 92;

export function EvalGraph({ moves, currentPly, userColor, onSelectPly }: EvalGraphProps) {
  const gradId = useId().replace(/:/g, '');
  const [hoverPly, setHoverPly] = useState<number | null>(null);

  if (moves.length === 0) return null;

  const points: number[] = [50];
  for (const m of moves) {
    const whitePct = m.color === 'white' ? m.winAfter : 100 - m.winAfter;
    points.push(Math.max(4, Math.min(96, whitePct)));
  }

  const total = Math.max(1, moves.length);
  const xFor = (plyIdx: number) => (plyIdx / total) * WIDTH;
  const yFor = (whitePct: number) =>
    userColor === 'white'
      ? HEIGHT - (whitePct / 100) * HEIGHT
      : (whitePct / 100) * HEIGHT;

  const linePath = points
    .map((pct, i) => `${i === 0 ? 'M' : 'L'} ${xFor(i).toFixed(1)} ${yFor(pct).toFixed(1)}`)
    .join(' ');
  const midY = HEIGHT / 2;
  const areaPath = `${linePath} L ${WIDTH} ${midY} L 0 ${midY} Z`;

  const hoveredMove = hoverPly !== null && hoverPly > 0 ? moves[hoverPly - 1] ?? null : null;

  const plyFromClientX = (clientX: number, rect: DOMRect) => {
    if (rect.width <= 0) return 0;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return Math.round(ratio * moves.length);
  };

  return (
    <div className="gr-graph-wrap">
      {hoveredMove && (
        <div
          className="gr-graph-tip mono"
          style={{
            left: `${Math.max(10, Math.min(90, (hoveredMove.ply / total) * 100))}%`,
          }}
        >
          <span>
            {hoveredMove.moveNumber}
            {hoveredMove.color === 'white' ? '.' : '...'}
            {hoveredMove.san}
          </span>
          <span className={`gr-tip-sym is-${hoveredMove.tier}`}>
            {TIER_META[hoveredMove.tier].symbol}
          </span>
          <span className="muted">{formatEval(hoveredMove.evalAfter)}</span>
        </div>
      )}
      <svg
        className="gr-graph"
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        preserveAspectRatio="none"
        role="img"
        aria-label="Game evaluation chart — click or hover to jump to any move"
        onMouseMove={(e) => setHoverPly(plyFromClientX(e.clientX, e.currentTarget.getBoundingClientRect()))}
        onMouseLeave={() => setHoverPly(null)}
        onClick={(e) => onSelectPly(plyFromClientX(e.clientX, e.currentTarget.getBoundingClientRect()))}
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.34" />
            <stop offset="100%" stopColor="var(--accent)" stopOpacity="0.06" />
          </linearGradient>
        </defs>

        <rect x={0} y={0} width={WIDTH} height={midY} className="gr-graph-top" />
        <rect x={0} y={midY} width={WIDTH} height={midY} className="gr-graph-bottom" />
        <path d={areaPath} fill={`url(#${gradId})`} />
        <line x1={0} y1={midY} x2={WIDTH} y2={midY} className="gr-graph-mid" />
        <path d={linePath} className="gr-graph-line" />

        {moves.map((m) => {
          if (
            m.tier !== 'blunder' &&
            m.tier !== 'mistake' &&
            m.tier !== 'miss' &&
            m.tier !== 'brilliant' &&
            m.tier !== 'great'
          ) {
            return null;
          }
          const cx = xFor(m.ply);
          const cy = yFor(points[m.ply] ?? 50);
          return (
            <circle
              key={m.ply}
              cx={cx}
              cy={cy}
              r={m.ply === currentPly ? 4.8 : 3.4}
              className={`gr-graph-dot is-${m.tier}`}
            />
          );
        })}

        {hoverPly !== null && hoverPly >= 0 && hoverPly <= moves.length && (
          <line
            x1={xFor(hoverPly)}
            y1={0}
            x2={xFor(hoverPly)}
            y2={HEIGHT}
            className="gr-graph-hover"
          />
        )}

        {currentPly >= 0 && currentPly <= moves.length && (
          <g>
            <line
              x1={xFor(currentPly)}
              y1={0}
              x2={xFor(currentPly)}
              y2={HEIGHT}
              className="gr-graph-cursor"
            />
            {currentPly > 0 && (
              <circle
                cx={xFor(currentPly)}
                cy={yFor(points[currentPly] ?? 50)}
                r={4.2}
                className="gr-graph-active-dot"
              />
            )}
          </g>
        )}
      </svg>
    </div>
  );
}
