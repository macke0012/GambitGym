import { useMemo, useState } from 'react';
import type { Repertoire } from '../../types';
import { formatMoves } from '../../lib/chess-utils';
import { buildPrepReport } from '../../lib/prep-report';
import type { RecentGame } from '../../lib/recent-games';
import './PrepReportPanel.css';

export interface PrepReportPanelProps {
  games: RecentGame[];
  repertoires: Repertoire[];
  onAddReply: (repertoireId: string, epdBefore: string, san: string) => void;
  onAddManyReplies: (items: Array<{ repertoireId: string; epdBefore: string; san: string }>) => void;
  onSelectGame: (gameId: string, ply?: number) => void;
}

const TOP_MISSING_LIMIT = 6;
const TOP_DEVIATION_LIMIT = 5;

export function PrepReportPanel({
  games,
  repertoires,
  onAddReply,
  onAddManyReplies,
  onSelectGame,
}: PrepReportPanelProps) {
  const [showAllMissing, setShowAllMissing] = useState(false);

  const report = useMemo(() => buildPrepReport(games, repertoires), [games, repertoires]);

  const hasMoreMissing = report.missingReplies.length > TOP_MISSING_LIMIT;
  const visibleMissing = showAllMissing
    ? report.missingReplies
    : report.missingReplies.slice(0, TOP_MISSING_LIMIT);
  const visibleDeviations = report.userDeviations.slice(0, TOP_DEVIATION_LIMIT);

  const handleAddAllTop = () => {
    onAddManyReplies(
      visibleMissing.map((item) => ({
        repertoireId: item.repertoireId,
        epdBefore: item.epdBefore,
        san: item.playedSan,
      })),
    );
  };

  return (
    <section className="prp-panel" aria-label="Opening prep report">
      <div className="prp-head">
        <div className="prp-title-group">
          <h2>Prep report</h2>
          <span className="prp-total muted">
            {`${report.totalGames} ${report.totalGames === 1 ? 'game' : 'games'}`}
          </span>
        </div>

        <div className="prp-chips" aria-label="Prep summary">
          <span className="prp-chip is-on-book">
            <strong>{report.summary.onBook}</strong> On prep
          </span>
          <span className="prp-chip is-opponent-novelty">
            <strong>{report.summary.opponentNovelty}</strong> Opponent novelties
          </span>
          <span className="prp-chip is-user-deviated">
            <strong>{report.summary.userDeviated}</strong> Your deviations
          </span>
          <span className="prp-chip is-no-repertoire">
            <strong>{report.summary.noRepertoire}</strong> No repertoire
          </span>
        </div>
      </div>

      {report.totalGames === 0 ? (
        <p className="prp-empty muted">Load games to audit them against your saved repertoires.</p>
      ) : report.missingReplies.length === 0 && report.userDeviations.length === 0 ? (
        <p className="prp-empty muted">
          {report.summary.noRepertoire === report.totalGames
            ? 'Save a repertoire to spot missing opponent replies and your deviations.'
            : 'All audited games stayed on prep.'}
        </p>
      ) : (
        <div className="prp-sections">
          {visibleMissing.length > 0 && (
            <div className="prp-section" aria-label="Missing opponent replies">
              <div className="prp-section-head">
                <h3>Opponent novelties</h3>
                {report.missingReplies.length > 1 && (
                  <button type="button" className="primary prp-add-all" onClick={handleAddAllTop}>
                    Add all top replies
                  </button>
                )}
              </div>

              <ul className="prp-list">
                {visibleMissing.map((item) => {
                  const lineText = formatMoves([...item.movesBefore, item.playedSan]);
                  return (
                    <li key={item.key} className="prp-row">
                      <button
                        type="button"
                        className="prp-row-inspect"
                        onClick={() => onSelectGame(item.sampleGameId, item.samplePly)}
                        title={`Inspect game at ${lineText}`}
                      >
                        <span className="prp-line mono">{lineText}</span>
                        <span className="prp-row-meta muted">
                          <span className="prp-count">
                            {`${item.count}× · ${item.losses}L`}
                          </span>
                          {item.repertoireName && (
                            <span className="prp-rep">{item.repertoireName}</span>
                          )}
                        </span>
                      </button>

                      <button
                        type="button"
                        className="prp-add-btn"
                        onClick={() => onAddReply(item.repertoireId, item.epdBefore, item.playedSan)}
                      >
                        Add
                      </button>
                    </li>
                  );
                })}
              </ul>

              {hasMoreMissing && (
                <button
                  type="button"
                  className="prp-show-all"
                  onClick={() => setShowAllMissing((prev) => !prev)}
                >
                  {showAllMissing ? 'Show top 6' : `Show all (${report.missingReplies.length})`}
                </button>
              )}
            </div>
          )}

          {visibleDeviations.length > 0 && (
            <div className="prp-section" aria-label="Your deviations">
              <div className="prp-section-head">
                <h3>Your deviations</h3>
              </div>

              <ul className="prp-list">
                {visibleDeviations.map((item) => {
                  const expectedText = item.expectedSans.join(', ');
                  const contextMoves =
                    item.movesBefore.length > 0 ? formatMoves(item.movesBefore) : 'Move 1';
                  return (
                    <li key={item.key} className="prp-row">
                      <div className="prp-row-info">
                        <div className="prp-dev-text">
                          Played <span className="mono prp-san">{item.playedSan}</span> instead of{' '}
                          <span className="mono prp-san">{expectedText}</span>
                        </div>
                        <div className="prp-row-meta muted">
                          <span className="prp-count">
                            {`${item.count}×${item.losses > 0 ? ` · ${item.losses}L` : ''}`}
                          </span>
                          <span className="mono">{contextMoves}</span>
                          {item.repertoireName && (
                            <span className="prp-rep">{item.repertoireName}</span>
                          )}
                        </div>
                      </div>

                      <button
                        type="button"
                        className="prp-inspect-btn"
                        onClick={() => onSelectGame(item.sampleGameId, item.samplePly)}
                      >
                        Inspect
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

export default PrepReportPanel;
