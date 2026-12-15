import { useEffect, useState } from 'react';
import type { Color, Opening, OpeningIndex, Repertoire } from '../../types';
import { useExplorerSettings } from '../../lib/settings';
import { createRepertoire, loadRepertoires, saveRepertoires } from '../../lib/repertoire';
import { buildRepertoireFromStats, type BuildProgress, type RepertoireLine } from '../../lib/repertoire-builder';
import RepertoireTrainer from './RepertoireTrainer';

export interface VariationSessionProps {
  index: OpeningIndex;
  opening: Opening;
  color: Color;
  onExit: () => void;
  onOpenInBuilder: (repId: string) => void;
}

export default function VariationSession({
  index,
  opening,
  color,
  onExit,
  onOpenInBuilder,
}: VariationSessionProps) {
  const [settings] = useExplorerSettings();
  const [progress, setProgress] = useState<BuildProgress>({
    positionsFetched: 0,
    maxPositions: 90,
    addedMoves: 0,
  });
  const [session, setSession] = useState<{ rep: Repertoire; lines: RepertoireLine[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const ctrl = new AbortController();
    const repName = `${opening.name} (${color === 'white' ? 'White' : 'Black'})`;
    const existingList = loadRepertoires();
    const existing = existingList.find((r) => r.name === repName && r.color === color);
    const seedRep = existing ?? createRepertoire(repName, color);

    buildRepertoireFromStats(seedRep, {
      index,
      settings,
      seedMoves: opening.moves,
      targetPlies: Math.max(18, opening.moves.length + 12),
      minOpponentShare: 0.08,
      maxOpponentBranches: 3,
      maxPositions: 90,
      onProgress: setProgress,
      signal: ctrl.signal,
    }).then(
      (res) => {
        if (ctrl.signal.aborted) return;
        const latest = loadRepertoires();
        const updatedList = latest.some((r) => r.id === res.repertoire.id)
          ? latest.map((r) => (r.id === res.repertoire.id ? res.repertoire : r))
          : [...latest, res.repertoire];
        saveRepertoires(updatedList);
        setSession({ rep: res.repertoire, lines: res.lines });
      },
      (err: unknown) => {
        if (ctrl.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) return;
        setError(err instanceof Error ? err.message : String(err));
      },
    );

    return () => ctrl.abort();
  }, [index, opening, color, settings]);

  if (error) {
    return (
      <div className="rt-complete-card">
        <h2>Could not build variations</h2>
        <p className="muted">{error}</p>
        <button type="button" onClick={onExit}>
          Back to openings
        </button>
      </div>
    );
  }

  if (!session) {
    const pct = Math.min(100, Math.round((progress.positionsFetched / progress.maxPositions) * 100));
    return (
      <div className="rt-complete-card">
        <h2>Building variations from player data…</h2>
        <p className="muted">
          Exploring common replies to <strong>{opening.name}</strong> ({color}) using{' '}
          {settings.source === 'lichess' ? 'Lichess player' : 'Masters'} games.
        </p>
        <div className="rt-progress-bar" style={{ width: '100%', maxWidth: 360 }}>
          <div className="rt-progress-fill" style={{ width: `${pct}%` }} />
        </div>
        <p className="muted">
          {progress.positionsFetched} / {progress.maxPositions} positions · {progress.addedMoves} moves added
          {progress.currentOpening ? ` · ${progress.currentOpening}` : ''}
        </p>
        <button type="button" onClick={onExit}>
          Cancel
        </button>
      </div>
    );
  }

  if (session.lines.length === 0) {
    return (
      <div className="rt-complete-card">
        <h2>No variations found</h2>
        <p className="muted">
          Not enough game data was found to build variations past {opening.name}.
        </p>
        <div className="rt-complete-actions">
          <button type="button" onClick={() => onOpenInBuilder(session.rep.id)}>
            Open in Repertoire Builder
          </button>
          <button type="button" onClick={onExit}>
            Back
          </button>
        </div>
      </div>
    );
  }

  return (
    <RepertoireTrainer
      index={index}
      repertoire={session.rep}
      lines={session.lines}
      onExit={onExit}
      onEditRepertoire={() => onOpenInBuilder(session.rep.id)}
    />
  );
}
