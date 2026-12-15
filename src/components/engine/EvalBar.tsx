import type { CSSProperties } from 'react';
import type { Color, EngineEval } from '../../types';
import { evalWinPercent, formatEval } from '../../lib/engine';
import './EvalBar.css';

export interface EvalBarProps {
  eval: EngineEval | null;
  orientation: Color;
  analyzing?: boolean;
}

/**
 * Vertical evaluation bar (horizontal on narrow screens) displaying Stockfish's
 * White-perspective score and win-probability fill, flipped when `orientation === 'black'`.
 */
export default function EvalBar({ eval: ev, orientation, analyzing = false }: EvalBarProps) {
  const whitePct = evalWinPercent(ev);
  const label = formatEval(ev);
  const whiteLeads = whitePct >= 50;

  const classes = [
    'eval-bar',
    orientation === 'black' ? 'is-black' : 'is-white',
    whiteLeads ? 'is-white-lead' : 'is-black-lead',
    analyzing ? 'is-analyzing' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const barStyle = { '--eval-pct': `${whitePct.toFixed(2)}%` } as CSSProperties;
  const labelTitle = analyzing ? `Analyzing… (${label})` : `Evaluation: ${label}`;

  return (
    <div
      className={classes}
      style={barStyle}
      role="meter"
      aria-label={`Engine evaluation: ${label}`}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(whitePct)}
      aria-valuetext={label}
      aria-busy={analyzing || undefined}
      title={labelTitle}
    >
      <div className="eval-bar-fill" aria-hidden />
      <span className="eval-bar-label">{label}</span>
    </div>
  );
}
