// Fetch recent games from Lichess and Chess.com public APIs and identify their openings.
import { Chess } from 'chess.js';
import type { Color, Opening, OpeningIndex } from '../types';
import { playMoves, toEpd } from './chess-utils';
import { LICHESS_HOST, lichessAuthHeaders } from './lichess-auth';

export type GamePlatform = 'lichess' | 'chesscom';

export interface RecentGame {
  id: string;
  platform: GamePlatform;
  url: string;
  playedAt: number;
  speed: string;
  rated: boolean;
  userColor: Color;
  userRating?: number;
  opponentName: string;
  opponentRating?: number;
  result: 'win' | 'loss' | 'draw';
  moves: string[];
  /** Best matching named opening from OpeningIndex. */
  opening?: Opening;
  /** Platform-reported opening name if our local ECO index didn't match. */
  fallbackOpeningName?: string;
}

const ACCOUNTS_STORAGE_KEY = 'opening-trainer:game-accounts:v1';

export interface SavedGameAccounts {
  platform: GamePlatform;
  lichess: string;
  chesscom: string;
}

export function loadSavedGameAccounts(): SavedGameAccounts {
  try {
    if (typeof localStorage === 'undefined') return { platform: 'lichess', lichess: '', chesscom: '' };
    const raw = localStorage.getItem(ACCOUNTS_STORAGE_KEY);
    if (!raw) return { platform: 'lichess', lichess: '', chesscom: '' };
    const parsed = JSON.parse(raw) as Partial<SavedGameAccounts>;
    return {
      platform: parsed.platform === 'chesscom' ? 'chesscom' : 'lichess',
      lichess: typeof parsed.lichess === 'string' ? parsed.lichess : '',
      chesscom: typeof parsed.chesscom === 'string' ? parsed.chesscom : '',
    };
  } catch {
    return { platform: 'lichess', lichess: '', chesscom: '' };
  }
}

export function saveGameAccounts(accounts: SavedGameAccounts): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(ACCOUNTS_STORAGE_KEY, JSON.stringify(accounts));
  } catch {
    // ignore storage errors
  }
}

/** Parse SAN moves from a PGN string using chess.js. */
export function parsePgnMoves(pgn: string): string[] {
  if (!pgn.trim()) return [];
  const chess = new Chess();
  try {
    chess.loadPgn(pgn);
    return chess.history();
  } catch {
    return [];
  }
}

/** Build a trainable Opening object for any game (uses the matched Opening, or synthesizes one from the opening moves). */
export function openingForGame(game: RecentGame): Opening {
  if (game.opening) return game.opening;
  const slice = game.moves.slice(0, Math.min(8, game.moves.length));
  let epd = '';
  try {
    epd = toEpd(playMoves(slice).fen());
  } catch {
    epd = '';
  }
  const name = game.fallbackOpeningName || `Game vs ${game.opponentName}`;
  return {
    id: `game-${game.platform}-${game.id}`,
    eco: '—',
    name,
    family: name,
    moves: slice,
    epd,
  };
}

interface LichessPlayer {
  user?: { name?: string; id?: string };
  rating?: number;
  aiLevel?: number;
}

interface LichessGameJson {
  id?: string;
  variant?: string;
  speed?: string;
  rated?: boolean;
  createdAt?: number;
  winner?: 'white' | 'black';
  moves?: string;
  opening?: { eco?: string; name?: string };
  players?: {
    white?: LichessPlayer;
    black?: LichessPlayer;
  };
}

export interface FetchGamesOptions {
  max?: number;
  token?: string | null;
  signal?: AbortSignal;
  fetchFn?: typeof fetch;
}

/**
 * Fetch the most recent standard games for a Lichess username.
 */
export async function fetchLichessGames(
  username: string,
  index: OpeningIndex,
  opts: FetchGamesOptions = {},
): Promise<RecentGame[]> {
  const cleanUser = username.trim();
  if (!cleanUser) throw new Error('Enter a Lichess username.');

  const max = opts.max ?? 15;
  const fetchImpl = opts.fetchFn ?? fetch;
  const url = `${LICHESS_HOST}/api/games/user/${encodeURIComponent(cleanUser)}?max=${max}&opening=true&moves=true&pgnInJson=false`;
  const headers: Record<string, string> = {
    Accept: 'application/x-ndjson',
    ...lichessAuthHeaders(url, opts.token),
  };

  const res = await fetchImpl(url, { headers, signal: opts.signal });
  if (res.status === 404) throw new Error(`Lichess user "${cleanUser}" not found.`);
  if (res.status === 429) throw new Error('Lichess rate limit reached — try again in a minute.');
  if (!res.ok) throw new Error(`Lichess returned HTTP ${res.status}.`);

  const text = await res.text();
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const targetLower = cleanUser.toLowerCase();
  const games: RecentGame[] = [];

  for (const line of lines) {
    let raw: LichessGameJson;
    try {
      raw = JSON.parse(line) as LichessGameJson;
    } catch {
      continue;
    }
    if (!raw.id || (raw.variant && raw.variant !== 'standard')) continue;

    const blackName = raw.players?.black?.user?.name ?? raw.players?.black?.user?.id ?? 'Black';
    const isBlack =
      raw.players?.black?.user?.id?.toLowerCase() === targetLower ||
      blackName.toLowerCase() === targetLower;
    const userColor: Color = isBlack ? 'black' : 'white';

    const userPlayer = userColor === 'white' ? raw.players?.white : raw.players?.black;
    const oppPlayer = userColor === 'white' ? raw.players?.black : raw.players?.white;
    const oppName =
      oppPlayer?.user?.name ??
      oppPlayer?.user?.id ??
      (oppPlayer?.aiLevel ? `Stockfish Lv.${oppPlayer.aiLevel}` : 'Anonymous');

    const result: RecentGame['result'] =
      raw.winner === undefined ? 'draw' : raw.winner === userColor ? 'win' : 'loss';

    const moves = typeof raw.moves === 'string' && raw.moves.trim() ? raw.moves.trim().split(/\s+/) : [];
    const opening = index.nameFor(moves);
    const fallbackOpeningName = raw.opening?.name
      ? raw.opening.eco
        ? `${raw.opening.eco} ${raw.opening.name}`
        : raw.opening.name
      : undefined;

    games.push({
      id: raw.id,
      platform: 'lichess',
      url: `https://lichess.org/${raw.id}`,
      playedAt: typeof raw.createdAt === 'number' ? raw.createdAt : Date.now(),
      speed: raw.speed ?? 'rapid',
      rated: Boolean(raw.rated),
      userColor,
      userRating: userPlayer?.rating,
      opponentName: oppName,
      opponentRating: oppPlayer?.rating,
      result,
      moves,
      opening,
      fallbackOpeningName,
    });
  }

  return games;
}

interface ChessComPlayer {
  username?: string;
  rating?: number;
  result?: string;
}

interface ChessComGameJson {
  url?: string;
  pgn?: string;
  time_class?: string;
  end_time?: number;
  rated?: boolean;
  rules?: string;
  eco?: string;
  white?: ChessComPlayer;
  black?: ChessComPlayer;
}

function chessComResult(res?: string): RecentGame['result'] {
  if (res === 'win') return 'win';
  if (res === 'agreed' || res === 'stalemate' || res === 'repetition' || res === 'insufficient' || res === '50move' || res === 'timevsinsufficient') {
    return 'draw';
  }
  return 'loss';
}

function chessComEcoName(ecoUrl?: string): string | undefined {
  if (!ecoUrl) return undefined;
  try {
    const slug = ecoUrl.split('/openings/')[1];
    if (!slug) return undefined;
    return decodeURIComponent(slug).replace(/-/g, ' ').trim();
  } catch {
    return undefined;
  }
}

/**
 * Fetch the most recent standard games for a Chess.com username.
 */
export async function fetchChessComGames(
  username: string,
  index: OpeningIndex,
  opts: FetchGamesOptions = {},
): Promise<RecentGame[]> {
  const cleanUser = username.trim().toLowerCase();
  if (!cleanUser) throw new Error('Enter a Chess.com username.');

  const max = opts.max ?? 15;
  const fetchImpl = opts.fetchFn ?? fetch;

  const archivesRes = await fetchImpl(
    `https://api.chess.com/pub/player/${encodeURIComponent(cleanUser)}/games/archives`,
    { signal: opts.signal },
  );
  if (archivesRes.status === 404) throw new Error(`Chess.com user "${username.trim()}" not found.`);
  if (archivesRes.status === 429) throw new Error('Chess.com rate limit reached — try again shortly.');
  if (!archivesRes.ok) throw new Error(`Chess.com returned HTTP ${archivesRes.status}.`);

  const archivesJson = (await archivesRes.json()) as { archives?: unknown };
  const archives = Array.isArray(archivesJson.archives)
    ? archivesJson.archives.filter((u): u is string => typeof u === 'string')
    : [];
  if (archives.length === 0) return [];

  // Fetch from the newest monthly archive backwards until we have `max` standard games (cap at 2 months).
  const collected: RecentGame[] = [];
  for (let i = archives.length - 1; i >= Math.max(0, archives.length - 2) && collected.length < max; i--) {
    const monthRes = await fetchImpl(archives[i], { signal: opts.signal });
    if (!monthRes.ok) continue;
    const monthJson = (await monthRes.json()) as { games?: unknown };
    const rawGames = Array.isArray(monthJson.games) ? (monthJson.games as ChessComGameJson[]) : [];

    for (let j = rawGames.length - 1; j >= 0 && collected.length < max; j--) {
      const g = rawGames[j];
      if (!g || (g.rules && g.rules !== 'chess') || !g.pgn) continue;

      const blackName = g.black?.username ?? 'Black';
      const isBlack = blackName.toLowerCase() === cleanUser;
      const userColor: Color = isBlack ? 'black' : 'white';
      const userPlayer = userColor === 'white' ? g.white : g.black;
      const oppPlayer = userColor === 'white' ? g.black : g.white;

      const moves = parsePgnMoves(g.pgn);
      if (moves.length === 0) continue;

      const opening = index.nameFor(moves);
      const id = g.url?.split('/').pop() ?? `${g.end_time ?? Date.now()}-${j}`;

      collected.push({
        id,
        platform: 'chesscom',
        url: g.url ?? `https://www.chess.com/member/${encodeURIComponent(cleanUser)}`,
        playedAt: typeof g.end_time === 'number' ? g.end_time * 1000 : Date.now(),
        speed: g.time_class ?? 'rapid',
        rated: Boolean(g.rated),
        userColor,
        userRating: userPlayer?.rating,
        opponentName: oppPlayer?.username ?? 'Opponent',
        opponentRating: oppPlayer?.rating,
        result: chessComResult(userPlayer?.result),
        moves,
        opening,
        fallbackOpeningName: chessComEcoName(g.eco),
      });
    }
  }

  return collected;
}
