import type { Color, ReviewedMove } from '../../types';

export interface EvalGraphProps {
  moves: ReviewedMove[];
  currentPly: number;
  userColor: Color;
  onSelectPly: (ply: number) => void;
}

const WIDTH = 520;
const HEIGHT = 88;

export function EvalGraph({ moves, currentPly, userColor, onSelectPly }: EvalGraphProps) {
  if (moves.length === 0) return null;

  // Compute White win% at each ply (0..moves.length)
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

  return (
    <div className="gr-graph-wrap">
      <svg
        className="gr-graph"
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        preserveAspectRatio="none"
        role="img"
        aria-label="Game evaluation chart — click a point to jump to that move"
        onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          if (rect.width <= 0) return;
          const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
          const targetPly = Math.round(ratio * moves.length);
          onSelectPly(targetPly);
        }}
      >
        <rect x={0} y={0} width={WIDTH} height={midY} className="gr-graph-top" />
        <rect x={0} y={midY} width={WIDTH} height={midY} className="gr-graph-bottom" />
        <path d={areaPath} className="gr-graph-area" />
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
              r={m.ply === currentPly ? 4.5 : 3.2}
              className={`gr-graph-dot is-${m.tier}`}
            />
          );
        })}

        {currentPly >= 0 && currentPly <= moves.length && (
          <line
            x1={xFor(currentPly)}
            y1={0}
            x2={xFor(currentPly)}
            y2={HEIGHT}
            className="gr-graph-cursor"
          />
        )}
      </svg>
    </div>
  );
}
