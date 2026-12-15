// Audit recent games against the user's saved opening repertoires.
import { Chess } from 'chess.js';
import type { GameAuditResult, Repertoire } from '../types';
import { START_FEN, toEpd } from './chess-utils';
import type { RecentGame } from './recent-games';

export interface GameAuditSummary {
  onBook: number;
  userDeviated: number;
  opponentNovelty: number;
  noRepertoire: number;
}

interface GameStep {
  epdBefore: string;
  playedSan: string;
  normalizedSan: string | null;
}

function buildGameSteps(moves: string[]): GameStep[] {
  const chess = new Chess(START_FEN);
  const steps: GameStep[] = [];

  for (const san of moves) {
    const epdBefore = toEpd(chess.fen());
    try {
      const moved = chess.move(san);
      steps.push({ epdBefore, playedSan: san, normalizedSan: moved.san });
    } catch {
      steps.push({ epdBefore, playedSan: san, normalizedSan: null });
      break;
    }
  }

  return steps;
}

function auditGameAgainstRepertoire(
  game: RecentGame,
  steps: GameStep[],
  rep: Repertoire,
): GameAuditResult {
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    const node = rep.nodes[step.epdBefore];
    if (!node || node.moves.length === 0) {
      return {
        status: 'on-book',
        repertoireId: rep.id,
        repertoireName: rep.name,
        inPrepPlies: i,
      };
    }

    const matched = node.moves.some(
      (m) => m.san === step.playedSan || (step.normalizedSan !== null && m.san === step.normalizedSan),
    );
    if (!matched) {
      const sideToMove = i % 2 === 0 ? 'white' : 'black';
      const by = sideToMove === game.userColor ? 'user' : 'opponent';
      return {
        status: by === 'user' ? 'user-deviated' : 'opponent-novelty',
        repertoireId: rep.id,
        repertoireName: rep.name,
        inPrepPlies: i,
        deviation: {
          ply: i,
          movesBefore: game.moves.slice(0, i),
          epdBefore: step.epdBefore,
          playedSan: step.playedSan,
          expectedSans: node.moves.map((m) => m.san),
          by,
        },
      };
    }
  }

  return {
    status: 'on-book',
    repertoireId: rep.id,
    repertoireName: rep.name,
    inPrepPlies: steps.length,
  };
}

/**
 * Audit a single recent game against all matching user repertoires.
 * Picks the matching repertoire with the deepest prep overlap (`inPrepPlies`).
 */
export function auditGameAgainstRepertoires(
  game: RecentGame,
  repertoires: Repertoire[],
): GameAuditResult {
  const matching = repertoires.filter(
    (r) => r.color === game.userColor && Object.keys(r.nodes).length > 0,
  );
  if (matching.length === 0) {
    return { status: 'no-repertoire', inPrepPlies: 0 };
  }

  const steps = buildGameSteps(game.moves);
  let best: GameAuditResult | null = null;

  for (const rep of matching) {
    const result = auditGameAgainstRepertoire(game, steps, rep);
    if (!best || result.inPrepPlies > best.inPrepPlies) {
      best = result;
    }
  }

  return best ?? { status: 'no-repertoire', inPrepPlies: 0 };
}

/** Aggregate audit status counts across a list of recent games. */
export function auditGamesSummary(
  games: RecentGame[],
  repertoires: Repertoire[],
): GameAuditSummary {
  const summary: GameAuditSummary = {
    onBook: 0,
    userDeviated: 0,
    opponentNovelty: 0,
    noRepertoire: 0,
  };

  for (const game of games) {
    const result = auditGameAgainstRepertoires(game, repertoires);
    switch (result.status) {
      case 'on-book':
        summary.onBook++;
        break;
      case 'user-deviated':
        summary.userDeviated++;
        break;
      case 'opponent-novelty':
        summary.opponentNovelty++;
        break;
      case 'no-repertoire':
        summary.noRepertoire++;
        break;
    }
  }

  return summary;
}
