import { useMemo } from 'react';
import type { GameAuditResult, Repertoire } from '../../types';
import { auditGameAgainstRepertoires } from '../../lib/game-audit';
import type { RecentGame } from '../../lib/recent-games';
import './GameAuditCard.css';

export interface GameAuditCardProps {
  game: RecentGame;
  repertoires: Repertoire[];
  onJumpToPly?: (ply: number) => void;
  onAddOpponentReply?: (repertoireId: string, epdBefore: string, san: string) => void;
}

function formatBadgeLabel(audit: GameAuditResult, userColor: RecentGame['userColor']): string {
  switch (audit.status) {
    case 'on-book':
      return 'On prep';
    case 'user-deviated': {
      const moveNum = audit.deviation ? Math.floor(audit.deviation.ply / 2) + 1 : 1;
      return `You deviated · move ${moveNum}`;
    }
    case 'opponent-novelty': {
      const moveNum = audit.deviation ? Math.floor(audit.deviation.ply / 2) + 1 : 1;
      return `Opponent novelty · move ${moveNum}`;
    }
    case 'no-repertoire':
      return `No repertoire for ${userColor === 'white' ? 'White' : 'Black'}`;
  }
}

export function GameAuditCard({
  game,
  repertoires,
  onJumpToPly,
  onAddOpponentReply,
}: GameAuditCardProps) {
  const audit = useMemo(
    () => auditGameAgainstRepertoires(game, repertoires),
    [game, repertoires],
  );

  const badgeLabel = formatBadgeLabel(audit, game.userColor);
  const deviation = audit.deviation;
  const deviationMoveNumber = deviation ? Math.floor(deviation.ply / 2) + 1 : null;

  return (
    <section className="gac-card" aria-label="Repertoire audit">
      <div className="gac-head">
        <h3>Repertoire audit</h3>
        <span className={`gac-badge is-${audit.status}`}>{badgeLabel}</span>
      </div>

      {audit.status === 'no-repertoire' ? (
        <p className="gac-empty muted">
          Save a {game.userColor === 'white' ? 'White' : 'Black'} repertoire to check where this game left your prep.
        </p>
      ) : (
        <div className="gac-meta">
          {audit.repertoireName && <span className="gac-rep-name">{audit.repertoireName}</span>}
          <span className="gac-prep-count muted">
            {audit.inPrepPlies} {audit.inPrepPlies === 1 ? 'ply' : 'plies'} in prep
          </span>
        </div>
      )}

      {deviation && deviationMoveNumber !== null && (
        <div className="gac-deviation">
          <div className="gac-moves">
            <span className="gac-played mono">Played {deviation.playedSan}</span>
            <span className="gac-sep muted" aria-hidden="true">
              vs
            </span>
            <span className="gac-expected mono">Expected: {deviation.expectedSans.join(', ')}</span>
          </div>

          <div className="gac-actions">
            <button
              type="button"
              disabled={!onJumpToPly}
              onClick={() => onJumpToPly?.(deviation.ply + 1)}
            >
              Jump to move {deviationMoveNumber}
            </button>

            {deviation.by === 'opponent' && (
              <button
                type="button"
                className="primary"
                disabled={!onAddOpponentReply || !audit.repertoireId}
                onClick={() => {
                  if (audit.repertoireId && onAddOpponentReply) {
                    onAddOpponentReply(audit.repertoireId, deviation.epdBefore, deviation.playedSan);
                  }
                }}
              >
                Add {deviation.playedSan} to repertoire
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

export default GameAuditCard;
