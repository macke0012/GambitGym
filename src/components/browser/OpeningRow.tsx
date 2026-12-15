import { memo } from 'react';
import type { Opening } from '../../types';
import { formatMoves } from '../../lib/chess-utils';

/** "Family: **Variation**", or just the variation (or family) when the family is already shown. */
export function OpeningName({ opening, inFamily = false }: { opening: Opening; inFamily?: boolean }) {
  if (!opening.variation) return <strong>{opening.family}</strong>;
  if (inFamily) return <strong>{opening.variation}</strong>;
  return (
    <>
      <span className="ob-name-family">{opening.family}: </span>
      <strong>{opening.variation}</strong>
    </>
  );
}

export interface OpeningRowProps {
  opening: Opening;
  selected: boolean;
  onSelect: (opening: Opening) => void;
  /** Rendered inside its family's expanded list, so the family part of the name is left out. */
  inFamily?: boolean;
}

/** One selectable opening in the finder list. `data-row`/`data-id` drive keyboard navigation. */
const OpeningRow = memo(function OpeningRow({ opening, selected, onSelect, inFamily }: OpeningRowProps) {
  const moves = formatMoves(opening.moves);
  return (
    <button
      type="button"
      className={selected ? 'ob-row is-selected' : 'ob-row'}
      data-row=""
      data-id={opening.id}
      aria-pressed={selected}
      title={`${opening.name}\n${moves}`}
      onClick={() => onSelect(opening)}
    >
      <span className="ob-row-top">
        <span className="ob-row-name">
          <OpeningName opening={opening} inFamily={inFamily} />
        </span>
        <span className="ob-eco">{opening.eco}</span>
      </span>
      <span className="ob-row-moves">{moves}</span>
    </button>
  );
});

export default OpeningRow;
