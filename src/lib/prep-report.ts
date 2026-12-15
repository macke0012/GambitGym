// Aggregate recent-game repertoire audit results into a batch prep report.
import type { Repertoire } from '../types';
import { auditGameAgainstRepertoires } from './game-audit';
import type { RecentGame } from './recent-games';

export interface PrepMissingReply {
  key: string;
  repertoireId: string;
  repertoireName: string;
  epdBefore: string;
  movesBefore: string[];
  playedSan: string;
  expectedSans: string[];
  count: number;
  wins: number;
  losses: number;
  draws: number;
  sampleGameId: string;
  samplePly: number;
}

export interface PrepUserDeviation {
  key: string;
  repertoireId: string;
  repertoireName: string;
  movesBefore: string[];
  playedSan: string;
  expectedSans: string[];
  count: number;
  losses: number;
  sampleGameId: string;
  samplePly: number;
}

export interface PrepReport {
  totalGames: number;
  summary: {
    onBook: number;
    userDeviated: number;
    opponentNovelty: number;
    noRepertoire: number;
  };
  missingReplies: PrepMissingReply[];
  userDeviations: PrepUserDeviation[];
}

function compareByCountThenLosses<T extends { count: number; losses: number }>(a: T, b: T): number {
  return b.count - a.count || b.losses - a.losses;
}

/**
 * Audit each game against the user's repertoires and aggregate opponent novelties
 * (missing replies) and user deviations across the batch.
 */
export function buildPrepReport(games: RecentGame[], repertoires: Repertoire[]): PrepReport {
  const summary = {
    onBook: 0,
    userDeviated: 0,
    opponentNovelty: 0,
    noRepertoire: 0,
  };

  const missingMap = new Map<string, PrepMissingReply>();
  const deviationMap = new Map<string, PrepUserDeviation>();

  for (const game of games) {
    const result = auditGameAgainstRepertoires(game, repertoires);

    switch (result.status) {
      case 'on-book':
        summary.onBook++;
        break;
      case 'no-repertoire':
        summary.noRepertoire++;
        break;
      case 'opponent-novelty': {
        summary.opponentNovelty++;
        const dev = result.deviation;
        if (dev && result.repertoireId !== undefined) {
          const key = `${result.repertoireId}|${dev.epdBefore}|${dev.playedSan}`;
          let entry = missingMap.get(key);
          if (!entry) {
            entry = {
              key,
              repertoireId: result.repertoireId,
              repertoireName: result.repertoireName ?? '',
              epdBefore: dev.epdBefore,
              movesBefore: [...dev.movesBefore],
              playedSan: dev.playedSan,
              expectedSans: [...dev.expectedSans],
              count: 0,
              wins: 0,
              losses: 0,
              draws: 0,
              sampleGameId: game.id,
              samplePly: dev.ply,
            };
            missingMap.set(key, entry);
          }
          entry.count++;
          if (game.result === 'win') entry.wins++;
          else if (game.result === 'loss') entry.losses++;
          else entry.draws++;
        }
        break;
      }
      case 'user-deviated': {
        summary.userDeviated++;
        const dev = result.deviation;
        if (dev && result.repertoireId !== undefined) {
          const key = `${result.repertoireId}|${dev.epdBefore}|${dev.playedSan}`;
          let entry = deviationMap.get(key);
          if (!entry) {
            entry = {
              key,
              repertoireId: result.repertoireId,
              repertoireName: result.repertoireName ?? '',
              movesBefore: [...dev.movesBefore],
              playedSan: dev.playedSan,
              expectedSans: [...dev.expectedSans],
              count: 0,
              losses: 0,
              sampleGameId: game.id,
              samplePly: dev.ply,
            };
            deviationMap.set(key, entry);
          }
          entry.count++;
          if (game.result === 'loss') entry.losses++;
        }
        break;
      }
    }
  }

  return {
    totalGames: games.length,
    summary,
    missingReplies: Array.from(missingMap.values()).sort(compareByCountThenLosses),
    userDeviations: Array.from(deviationMap.values()).sort(compareByCountThenLosses),
  };
}
