import { describe, expect, it } from 'vitest';
import type { Opening, OpeningIndex } from '../types';
import { playMoves, toEpd } from './chess-utils';
import { fetchChessComGames, fetchLichessGames, openingForGame, parsePgnMoves } from './recent-games';

const sicilian: Opening = {
  id: 'B20-sicilian',
  eco: 'B20',
  name: 'Sicilian Defense',
  family: 'Sicilian Defense',
  moves: ['e4', 'c5'],
  epd: toEpd(playMoves(['e4', 'c5']).fen()),
};

const italian: Opening = {
  id: 'C50-italian',
  eco: 'C50',
  name: 'Italian Game',
  family: 'Italian Game',
  moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'],
  epd: toEpd(playMoves(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4']).fen()),
};

const testIndex: OpeningIndex = {
  openings: [sicilian, italian],
  byId: new Map([
    [sicilian.id, sicilian],
    [italian.id, italian],
  ]),
  byEpd: new Map([
    [sicilian.epd, [sicilian]],
    [italian.epd, [italian]],
  ]),
  search: () => [],
  continuations: () => [],
  nameFor: (moves) => {
    if (moves.length >= 5 && moves.slice(0, 5).join(' ') === italian.moves.join(' ')) return italian;
    if (moves.length >= 2 && moves.slice(0, 2).join(' ') === sicilian.moves.join(' ')) return sicilian;
    return undefined;
  },
};

describe('recent-games', () => {
  it('parses Chess.com PGNs with clock comments', () => {
    const pgn = `[Event "Live Chess"]
[Site "Chess.com"]
[White "alice"]
[Black "bob"]

1. e4 {[%clk 0:03:00]} 1... c5 {[%clk 0:02:59.5]} 2. Nf3 {[%clk 0:02:58]} 2... d6 1-0`;
    expect(parsePgnMoves(pgn)).toEqual(['e4', 'c5', 'Nf3', 'd6']);
  });

  it('fetches and matches Lichess NDJSON games', async () => {
    const ndjson = [
      JSON.stringify({
        id: 'abc123',
        variant: 'standard',
        speed: 'blitz',
        rated: true,
        createdAt: 1700000000000,
        winner: 'black',
        moves: 'e4 c5 Nf3 d6 d4 cxd4',
        players: {
          white: { user: { name: 'Rival', id: 'rival' }, rating: 1550 },
          black: { user: { name: 'Alice', id: 'alice' }, rating: 1600 },
        },
        opening: { eco: 'B50', name: 'Sicilian Defense' },
      }),
      JSON.stringify({
        id: 'variant1',
        variant: 'chess960',
        moves: 'e4 e5',
        players: {
          white: { user: { name: 'Alice', id: 'alice' } },
          black: { user: { name: 'Bob', id: 'bob' } },
        },
      }),
    ].join('\n');

    const mockFetch: typeof fetch = async () =>
      new Response(ndjson, { status: 200, headers: { 'Content-Type': 'application/x-ndjson' } });

    const games = await fetchLichessGames('alice', testIndex, { fetchFn: mockFetch });
    expect(games).toHaveLength(1);
    expect(games[0].userColor).toBe('black');
    expect(games[0].result).toBe('win');
    expect(games[0].opponentName).toBe('Rival');
    expect(games[0].opening?.id).toBe(sicilian.id);
  });

  it('fetches and matches Chess.com games from latest archive', async () => {
    const pgn = `1. e4 {[%clk 0:05:00]} 1... e5 2. Nf3 Nc6 3. Bc4 Bc5 1-0`;
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith('/games/archives')) {
        return new Response(
          JSON.stringify({ archives: ['https://api.chess.com/pub/player/alice/games/2026/12'] }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          games: [
            {
              url: 'https://www.chess.com/game/live/999',
              pgn,
              time_class: 'rapid',
              end_time: 1700000100,
              rated: true,
              rules: 'chess',
              eco: 'https://www.chess.com/openings/Italian-Game',
              white: { username: 'Alice', rating: 1480, result: 'win' },
              black: { username: 'Bob', rating: 1470, result: 'resigned' },
            },
          ],
        }),
        { status: 200 },
      );
    };

    const games = await fetchChessComGames('Alice', testIndex, { fetchFn: mockFetch });
    expect(games).toHaveLength(1);
    expect(games[0].platform).toBe('chesscom');
    expect(games[0].userColor).toBe('white');
    expect(games[0].result).toBe('win');
    expect(games[0].opening?.id).toBe(italian.id);
    expect(openingForGame(games[0]).id).toBe(italian.id);
  });

  it('synthesizes a trainable opening when a game leaves book early', () => {
    const o = openingForGame({
      id: 'g1',
      platform: 'chesscom',
      url: 'https://chess.com/game/1',
      playedAt: Date.now(),
      speed: 'blitz',
      rated: true,
      userColor: 'white',
      opponentName: 'Bob',
      result: 'loss',
      moves: ['a3', 'e5', 'b4', 'd5'],
      fallbackOpeningName: 'Anderssen Opening',
    });
    expect(o.name).toBe('Anderssen Opening');
    expect(o.moves).toEqual(['a3', 'e5', 'b4', 'd5']);
  });
});
