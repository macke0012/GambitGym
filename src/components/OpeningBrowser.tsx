import { useCallback, useEffect, useRef, useState } from 'react';
import type { Color, DrillMode, Opening, OpeningIndex } from '../types';
import OpeningFinder from './browser/OpeningFinder';
import OpeningDetail from './browser/OpeningDetail';
import { defaultColorFor, loadPrefs, savePrefs } from './browser/helpers';
import './OpeningBrowser.css';

export interface OpeningBrowserProps {
  index: OpeningIndex;
  /** Start a drill for this opening. */
  onTrain: (opening: Opening, color: Color, mode: DrillMode) => void;
  /** Auto-build deep variations from player stats and rep all of them. */
  onRepVariations?: (opening: Opening, color: Color) => void;
}

interface Selection {
  opening: Opening | null;
  color: Color;
}

export default function OpeningBrowser({ index, onTrain, onRepVariations }: OpeningBrowserProps) {
  // Restore the last selection, colour and mode (ids no longer in the index are dropped).
  const [initial] = useState(() => loadPrefs((id) => index.byId.has(id)));
  const [selection, setSelection] = useState<Selection>(() => {
    const opening = (initial.id && index.byId.get(initial.id)) || null;
    return { opening, color: initial.color ?? (opening ? defaultColorFor(opening) : 'white') };
  });
  const [mode, setMode] = useState<DrillMode>(initial.mode ?? 'line');
  const { opening, color } = selection;

  useEffect(() => {
    savePrefs({ id: opening?.id, color, mode });
  }, [opening, color, mode]);

  // Picking another opening resets the colour to that opening's natural side.
  const select = useCallback((next: Opening) => {
    setSelection((prev) =>
      prev.opening?.id === next.id ? prev : { opening: next, color: defaultColorFor(next) },
    );
  }, []);

  const setColor = useCallback((next: Color) => {
    setSelection((prev) => (prev.color === next ? prev : { ...prev, color: next }));
  }, []);

  const train = useCallback(() => {
    if (opening) onTrain(opening, color, mode);
  }, [onTrain, opening, color, mode]);

  const repVariations = useCallback(() => {
    if (opening && onRepVariations) onRepVariations(opening, color);
  }, [onRepVariations, opening, color]);

  const detailRef = useRef<HTMLElement>(null);
  // After the pending selection has rendered, so the focus lands on the up-to-date panel.
  const focusDetail = useCallback(() => {
    requestAnimationFrame(() => detailRef.current?.focus());
  }, []);

  return (
    <div className="ob">
      <OpeningFinder index={index} selectedId={opening?.id ?? null} onSelect={select} onCommit={focusDetail} />
      <OpeningDetail
        index={index}
        opening={opening}
        color={color}
        mode={mode}
        onSelect={select}
        onColorChange={setColor}
        onModeChange={setMode}
        onTrain={train}
        onRepVariations={onRepVariations ? repVariations : undefined}
        panelRef={detailRef}
      />
    </div>
  );
}
