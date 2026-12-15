// Shared helpers. Owned by the integrator — agents may use, not change.
import { Chess } from 'chess.js';

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

/**
 * FEN -> EPD: drop the halfmove clock and fullmove number so the same position
 * reached by different move orders (transpositions) gets the same key.
 * The en-passant square is kept only if an en-passant capture is actually legal,
 * matching chess.js behaviour (chess.js >= 1.0 already only records legal ep squares).
 */
export function toEpd(fen: string): string {
  return fen.split(' ').slice(0, 4).join(' ');
}

export const START_EPD = toEpd(START_FEN);

/** Play SAN moves from the start position; returns the game. Throws on an illegal move. */
export function playMoves(moves: string[]): Chess {
  const game = new Chess();
  for (const san of moves) game.move(san);
  return game;
}

/** Format SAN moves as numbered text: "1. e4 e5 2. Nf3 Nc6". */
export function formatMoves(moves: string[]): string {
  const parts: string[] = [];
  moves.forEach((san, i) => {
    if (i % 2 === 0) parts.push(`${i / 2 + 1}. ${san}`);
    else parts.push(san);
  });
  return parts.join(' ');
}
