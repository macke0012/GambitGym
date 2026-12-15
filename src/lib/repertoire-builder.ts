// Builds deep multi-variation repertoires from real player statistics and extracts distinct lines to rep.
import { Chess } from 'chess.js';
import type {
  ExplorerSettings,
  OpeningIndex,
  PositionStats,
  Repertoire,
} from '../types';
import { START_FEN, toEpd } from './chess-utils';
import { getPositionStats } from './explorer';
import { addMoveToRepertoire, epdToFen, turnOfEpd } from './repertoire';

export interface RepertoireLine {
  id: string;
  /** Full SAN sequence from the starting position. */
  moves: string[];
  /** Ply index where the user's variation starts (0 for full repertoire, or seedMoves.length). */
  startPly: number;
  /** Most specific named opening along the line, if any. */
  opening?: { eco: string; name: string };
  /** Number of user-color moves from startPly to end of line. */
  userMoveCount: number;
}

export interface BuildProgress {
  positionsFetched: number;
  maxPositions: number;
  addedMoves: number;
  currentOpening?: string;
}

export type StatsFetcher = (
  fen: string,
  settings: ExplorerSettings,
  opts: { index: OpeningIndex; signal?: AbortSignal },
) => Promise<PositionStats>;

export interface BuildRepertoireOptions {
  index: OpeningIndex;
  settings: ExplorerSettings;
  /** Optional starting line (e.g. ['e4', 'c5']) to build variations from. */
  seedMoves?: string[];
  /** Total plies from start (or at least seedMoves.length + 12). Default 18 (9 full moves). */
  targetPlies?: number;
  /** Minimum game share (0..1) for opponent replies to create a branch. Default 0.08. */
  minOpponentShare?: number;
  /** Maximum opponent branches at early positions. Default 3. */
  maxOpponentBranches?: number;
  /** Maximum user moves picked automatically per position (1 = crisp main move per branch). Default 1. */
  maxUserBranches?: number;
  /** Minimum games for a move to qualify (falls back to top move if shallow). */
  minGames?: number;
  /** Soft cap on total explorer positions fetched per build before stopping new branches. Default 80. */
  maxPositions?: number;
  /** Injectable fetcher (defaults to getPositionStats). */
  fetchStats?: StatsFetcher;
  onProgress?: (progress: BuildProgress) => void;
  signal?: AbortSignal;
}

export interface BuildRepertoireResult {
  repertoire: Repertoire;
  positionsFetched: number;
  addedMoves: number;
  lines: RepertoireLine[];
  notice?: string;
}

/**
 * Extract all distinct root-to-leaf lines from a repertoire (optionally starting after `seedMoves`).
 */
export function extractRepertoireLines(
  rep: Repertoire,
  index?: OpeningIndex,
  seedMoves: string[] = [],
  maxLines = 200,
): RepertoireLine[] {
  const chess = new Chess(START_FEN);
  const pathEpds = new Set<string>([toEpd(chess.fen())]);

  for (const san of seedMoves) {
    try {
      chess.move(san);
    } catch {
      return [];
    }
    pathEpds.add(toEpd(chess.fen()));
  }

  const startEpd = toEpd(chess.fen());
  const startPly = seedMoves.length;
  const lines: RepertoireLine[] = [];

  function countUserMoves(fullMoves: string[]): number {
    let count = 0;
    for (let ply = startPly; ply < fullMoves.length; ply++) {
      const mover = ply % 2 === 0 ? 'white' : 'black';
      if (mover === rep.color) count++;
    }
    return count;
  }

  function dfs(epd: string, moves: string[]): void {
    if (lines.length >= maxLines) return;
    const node = rep.nodes[epd];
    const nextMoves = (node?.moves ?? []).filter((m) => !pathEpds.has(m.resultEpd));

    if (nextMoves.length === 0) {
      const userMoveCount = countUserMoves(moves);
      if (moves.length > startPly && userMoveCount > 0) {
        const op = index?.nameFor(moves);
        lines.push({
          id: moves.join(' '),
          moves,
          startPly,
          ...(op ? { opening: { eco: op.eco, name: op.name } } : {}),
          userMoveCount,
        });
      }
      return;
    }

    for (const m of nextMoves) {
      if (lines.length >= maxLines) break;
      pathEpds.add(m.resultEpd);
      dfs(m.resultEpd, [...moves, m.san]);
      pathEpds.delete(m.resultEpd);
    }
  }

  dfs(startEpd, [...seedMoves]);
  return lines;
}

/**
 * Crawl explorer statistics from `seedMoves` depth-first so every started variation
 * extends all the way to `targetPlies` (9+ full moves by default) instead of cutting off early.
 */
export async function buildRepertoireFromStats(
  rep: Repertoire,
  opts: BuildRepertoireOptions,
): Promise<BuildRepertoireResult> {
  const {
    index,
    settings,
    seedMoves = [],
    targetPlies = 18,
    minOpponentShare = 0.08,
    maxOpponentBranches = 3,
    maxUserBranches = 1,
    minGames = settings.minGames,
    maxPositions = 80,
    fetchStats = getPositionStats,
    onProgress,
    signal,
  } = opts;

  let current = rep;
  let addedMoves = 0;
  let positionsFetched = 0;
  let notice: string | undefined;

  // Ensure the seed line itself is connected from START_FEN.
  const chess = new Chess(START_FEN);
  for (const san of seedMoves) {
    const beforeFen = chess.fen();
    const played = chess.move(san);
    const res = addMoveToRepertoire(current, beforeFen, played.san);
    if (res && res.added) {
      current = res.repertoire;
      addedMoves++;
    }
  }

  const seedEpd = toEpd(chess.fen());
  const seedPly = seedMoves.length;
  // Extend substantially past the seed line so lines never end as short stubs.
  const effectiveTargetPlies = Math.max(targetPlies, seedPly + 12);
  // Hard ceiling in case we finish a user response at targetPlies.
  const hardMaxPositions = Math.round(maxPositions * 1.35);

  const visited = new Set<string>();

  async function expand(epd: string, ply: number, moves: string[]): Promise<void> {
    if (signal?.aborted) {
      throw new DOMException('The operation was aborted.', 'AbortError');
    }
    if (visited.has(epd)) return;

    const isUserTurn = turnOfEpd(epd) === current.color;
    // Stop at targetPlies unless it's currently the user's turn — play one more ply so the line ends on your move.
    if (ply > effectiveTargetPlies || (ply === effectiveTargetPlies && !isUserTurn)) {
      return;
    }
    if (positionsFetched >= hardMaxPositions) return;

    visited.add(epd);

    const fen = epdToFen(epd);
    const stats = await fetchStats(fen, settings, { index, signal });
    positionsFetched++;
    if (stats.notice && !notice) notice = stats.notice;

    const op = stats.opening ?? index.nameFor(moves);
    onProgress?.({
      positionsFetched,
      maxPositions,
      addedMoves,
      currentOpening: op ? `${op.eco} ${op.name}` : undefined,
    });

    // Fallback to named book continuations if stats are completely empty
    const candidateSans: Array<{ san: string; games: number; share: number }> =
      stats.moves.length > 0
        ? stats.moves
        : index.continuations(epd).map((c) => ({ san: c.san, games: c.weight, share: 1 }));

    if (candidateSans.length === 0) return;

    const depthPastSeed = ply - seedPly;

    if (isUserTurn) {
      // Respect existing user choices first; otherwise pick the top move(s) from player data.
      const existing = current.nodes[epd]?.moves ?? [];
      if (existing.length > 0) {
        for (const m of existing.slice(0, Math.max(1, maxUserBranches))) {
          await expand(m.resultEpd, ply + 1, [...moves, m.san]);
        }
        return;
      }

      const qualified = candidateSans.filter((m) => m.games >= minGames);
      const chosen = (qualified.length > 0 ? qualified : candidateSans.slice(0, 1)).slice(0, maxUserBranches);

      for (const m of chosen) {
        const res = addMoveToRepertoire(current, fen, m.san, { auto: false });
        if (res) {
          if (res.added) addedMoves++;
          current = res.repertoire;
          await expand(res.move.resultEpd, ply + 1, [...moves, res.move.san]);
        }
      }
    } else {
      // Opponent turn: branch into popular replies early, then follow mainlines deep to full depth.
      // Once we hit the soft position budget, stop opening new side branches (limit 1) so the active line still finishes deep.
      const overSoftBudget = positionsFetched >= maxPositions;
      const branchLimit = overSoftBudget
        ? 1
        : depthPastSeed >= 10
          ? 1
          : depthPastSeed >= 5
            ? Math.min(2, maxOpponentBranches)
            : maxOpponentBranches;

      const qualified = candidateSans.filter((m) => m.share >= minOpponentShare && m.games >= minGames);
      const chosen =
        qualified.length > 0
          ? qualified.slice(0, branchLimit)
          : candidateSans.slice(0, 1);

      // Build mainlines first, then only start secondary branches if still within soft budget.
      for (let i = 0; i < chosen.length; i++) {
        if (i > 0 && positionsFetched >= maxPositions) break;
        const m = chosen[i];
        const res = addMoveToRepertoire(current, fen, m.san, { auto: true });
        if (res) {
          if (res.added) addedMoves++;
          current = res.repertoire;
          await expand(res.move.resultEpd, ply + 1, [...moves, res.move.san]);
        }
      }
    }
  }

  await expand(seedEpd, seedPly, [...seedMoves]);

  const lines = extractRepertoireLines(current, index, seedMoves);
  return {
    repertoire: current,
    positionsFetched,
    addedMoves,
    lines,
    notice,
  };
}
