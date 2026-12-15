import { memo, useEffect, useMemo, useState } from 'react';
import type { Color, Opening, OpeningIndex } from '../../types';
import { loadRepertoires, subscribeRepertoires } from '../../lib/repertoire';
import { extractRepertoireLines } from '../../lib/repertoire-builder';
import { loadStudyProgress, subscribeStudyProgress } from '../../lib/study-progress';
import { formatLineMoves } from './helpers';

/** Lines listed before "and N more". */
const SHOWN_LINES = 6;

/** Repertoires and study progress from local storage, re-read whenever either store announces a change. */
function useLocalStudyData() {
  const [snap, setSnap] = useState(() => ({ reps: loadRepertoires(), progress: loadStudyProgress() }));
  useEffect(() => {
    const refresh = () => setSnap({ reps: loadRepertoires(), progress: loadStudyProgress() });
    const offReps = subscribeRepertoires(refresh);
    const offProgress = subscribeStudyProgress(refresh);
    return () => {
      offReps();
      offProgress();
    };
  }, []);
  return snap;
}

export interface OpeningLinesProps {
  index: OpeningIndex;
  opening: Opening;
  color: Color;
}

/**
 * The user's own lines after this opening, from the repertoire that "Build & rep all variations" keeps for
 * it, with which of them have been played through cleanly ("mastered").
 */
const OpeningLines = memo(function OpeningLines({ index, opening, color }: OpeningLinesProps) {
  const { reps, progress } = useLocalStudyData();

  const data = useMemo(() => {
    // Same name VariationSession gives the repertoire it builds for this opening and side.
    const name = `${opening.name} (${color === 'white' ? 'White' : 'Black'})`;
    const rep = reps.find((r) => r.name === name && r.color === color);
    if (!rep) return null;
    const lines = extractRepertoireLines(rep, index, opening.moves);
    const mastered = new Set(progress[rep.id]?.masteredLineIds ?? []);
    return { lines, mastered };
  }, [index, opening, color, reps, progress]);

  const side = color === 'white' ? 'White' : 'Black';
  const lines = data?.lines ?? [];
  const masteredCount = data ? lines.filter((l) => data.mastered.has(l.id)).length : 0;
  const shown = lines.slice(0, SHOWN_LINES);
  const more = lines.length - shown.length;

  return (
    <section className="ob-lines" aria-labelledby="ob-lines-title">
      <div className="ob-lines-head">
        <h3 id="ob-lines-title" className="cond">
          Your lines as {side}
        </h3>
        {lines.length > 0 && (
          <span className="ob-lines-tally" aria-label={`${masteredCount} of ${lines.length} mastered`}>
            <span className="led">{masteredCount}</span>
            <span aria-hidden> / {lines.length} mastered</span>
          </span>
        )}
      </div>
      {lines.length === 0 ? (
        <p className="ob-lines-empty">
          No lines from this opening as {side} yet. Build &amp; rep all variations follows the replies real players
          make and turns them into lines you can drill; they show up here with what you’ve mastered.
        </p>
      ) : (
        <>
          <ol className="ob-lines-list">
            {shown.map((line, i) => {
              const done = data?.mastered.has(line.id) ?? false;
              return (
                <li key={line.id} className={done ? 'is-mastered' : undefined}>
                  <span className="ob-line-no led" aria-hidden>
                    {String(i + 1).padStart(2, '0')}
                  </span>
                  <span className="ob-line-moves" title={formatLineMoves(line.moves, line.startPly)}>
                    {formatLineMoves(line.moves, line.startPly)}
                  </span>
                  <span className="ob-line-state">
                    {done ? (
                      <>
                        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
                          <path d="M2 6.5 4.8 9 10 3" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                        mastered
                      </>
                    ) : (
                      'not yet clean'
                    )}
                  </span>
                </li>
              );
            })}
          </ol>
          {more > 0 && (
            <p className="ob-lines-more">
              and {more} more {more === 1 ? 'line' : 'lines'} in your Repertoire
            </p>
          )}
        </>
      )}
    </section>
  );
});

export default OpeningLines;
