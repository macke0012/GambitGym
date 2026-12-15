// Pure repertoire state & storage helpers.
import { Chess } from 'chess.js';
import type {
  Color,
  OpeningIndex,
  PositionStats,
  Repertoire,
  RepertoireGap,
  RepertoireMove,
  RepertoireNode,
} from '../types';
import { START_EPD, toEpd } from './chess-utils';

const STORAGE_KEY = 'opening-trainer:repertoires:v1';

const listeners = new Set<() => void>();

export function subscribeRepertoires(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function notifyRepertoires(): void {
  for (const fn of listeners) fn();
}

/** Active side to move in a FEN or EPD string. */
export function turnOfEpd(fenOrEpd: string): Color {
  const parts = fenOrEpd.split(' ');
  return parts[1] === 'b' ? 'black' : 'white';
}

/** Convert an EPD to a valid FEN for chess.js (appending 0 1 clocks). */
export function epdToFen(fenOrEpd: string): string {
  const parts = fenOrEpd.trim().split(/\s+/);
  if (parts.length >= 6) return parts.slice(0, 6).join(' ');
  return `${parts.slice(0, 4).join(' ')} 0 1`;
}

function makeId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `rep-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Create a new empty repertoire. */
export function createRepertoire(name: string, color: Color): Repertoire {
  const now = Date.now();
  return {
    id: makeId(),
    name: name.trim() || (color === 'white' ? 'White Repertoire' : 'Black Repertoire'),
    color,
    nodes: {},
    createdAt: now,
    updatedAt: now,
  };
}

/** Load all saved repertoires from localStorage (returns [] on missing/corrupt data). */
export function loadRepertoires(): Repertoire[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (r): r is Repertoire =>
        r &&
        typeof r === 'object' &&
        typeof r.id === 'string' &&
        typeof r.name === 'string' &&
        (r.color === 'white' || r.color === 'black') &&
        typeof r.nodes === 'object' &&
        r.nodes !== null,
    );
  } catch {
    return [];
  }
}

/** Persist repertoires to localStorage. */
export function saveRepertoires(repertoires: Repertoire[]): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(repertoires));
    notifyRepertoires();
  } catch {
    // Best effort: ignore quota or private-mode errors.
  }
}

/** Ensure at least one White and one Black repertoire exist if storage is empty. */
export function ensureDefaultRepertoires(existing: Repertoire[]): Repertoire[] {
  if (existing.length > 0) return existing;
  return [createRepertoire('White Repertoire', 'white'), createRepertoire('Black Repertoire', 'black')];
}

/**
 * Add a legal move from `fenOrEpd` to the repertoire.
 * Returns null if the move is illegal in that position.
 */
export function addMoveToRepertoire(
  rep: Repertoire,
  fenOrEpd: string,
  san: string,
  options?: { auto?: boolean },
): { repertoire: Repertoire; move: RepertoireMove; added: boolean } | null {
  const epd = toEpd(fenOrEpd);
  const chess = new Chess(epdToFen(epd));
  let played;
  try {
    played = chess.move(san);
  } catch {
    return null;
  }
  const resultEpd = toEpd(chess.fen());
  const uci = `${played.from}${played.to}${played.promotion ?? ''}`;
  const existingNode: RepertoireNode = rep.nodes[epd] ?? { moves: [] };
  const existingMove = existingNode.moves.find((m) => m.san === played.san || m.resultEpd === resultEpd);

  if (existingMove) {
    return { repertoire: rep, move: existingMove, added: false };
  }

  const move: RepertoireMove = {
    san: played.san,
    uci,
    resultEpd,
    ...(options?.auto ? { auto: true } : {}),
    addedAt: Date.now(),
  };

  const nextNode: RepertoireNode = {
    ...existingNode,
    moves: [...existingNode.moves, move],
  };

  return {
    repertoire: {
      ...rep,
      nodes: { ...rep.nodes, [epd]: nextNode },
      updatedAt: Date.now(),
    },
    move,
    added: true,
  };
}

/** Remove a move (by SAN) from `epd` in the repertoire. */
export function removeMoveFromRepertoire(rep: Repertoire, epd: string, san: string): Repertoire {
  const node = rep.nodes[epd];
  if (!node) return rep;
  const filtered = node.moves.filter((m) => m.san !== san);
  if (filtered.length === node.moves.length) return rep;

  const nextNodes = { ...rep.nodes };
  if (filtered.length === 0 && !node.note) {
    delete nextNodes[epd];
  } else {
    nextNodes[epd] = { ...node, moves: filtered };
  }

  return {
    ...rep,
    nodes: nextNodes,
    updatedAt: Date.now(),
  };
}

/** Set or clear the note for a position EPD. */
export function setPositionNote(rep: Repertoire, epd: string, note: string): Repertoire {
  const trimmed = note.trim();
  const existing = rep.nodes[epd];
  if ((existing?.note ?? '') === trimmed) return rep;

  const nextNodes = { ...rep.nodes };
  if (!trimmed) {
    if (!existing || existing.moves.length === 0) {
      delete nextNodes[epd];
    } else {
      const { note: _dropped, ...rest } = existing;
      nextNodes[epd] = rest;
    }
  } else {
    nextNodes[epd] = {
      moves: existing?.moves ?? [],
      note: trimmed,
    };
  }

  return {
    ...rep,
    nodes: nextNodes,
    updatedAt: Date.now(),
  };
}

export interface AutoReplyOptions {
  /** Minimum game share (0..1) for an opponent reply to be added. Default 0.05 (5%). */
  minShare?: number;
  /** Minimum game count for an opponent reply to be added. Default 1. */
  minGames?: number;
  /** Maximum number of replies to auto-add in one position. Default 6. */
  maxReplies?: number;
}

/**
 * Automatically add popular opponent replies from `stats` when it is the opponent's turn.
 * No-op if it is the repertoire owner's turn.
 */
export function autoAddOpponentReplies(
  rep: Repertoire,
  fenOrEpd: string,
  stats: PositionStats,
  options: AutoReplyOptions = {},
): { repertoire: Repertoire; added: RepertoireMove[] } {
  const epd = toEpd(fenOrEpd);
  if (turnOfEpd(epd) === rep.color) {
    return { repertoire: rep, added: [] };
  }

  const minShare = options.minShare ?? 0.05;
  const minGames = options.minGames ?? 1;
  const maxReplies = options.maxReplies ?? 6;

  const candidates = stats.moves
    .filter((m) => m.share >= minShare && m.games >= minGames)
    .slice(0, maxReplies);

  let current = rep;
  const added: RepertoireMove[] = [];

  for (const cand of candidates) {
    const res = addMoveToRepertoire(current, epd, cand.san, { auto: true });
    if (res && res.added) {
      current = res.repertoire;
      added.push(res.move);
    }
  }

  return { repertoire: current, added };
}

/**
 * Find all reachable positions in the repertoire where it is the user's turn
 * and no move has been chosen yet (BFS from the starting position).
 */
export function findRepertoireGaps(
  rep: Repertoire,
  index?: OpeningIndex,
  maxGaps = 100,
): RepertoireGap[] {
  const gaps: RepertoireGap[] = [];
  const visited = new Set<string>([START_EPD]);
  const queue: Array<{ epd: string; moves: string[] }> = [{ epd: START_EPD, moves: [] }];

  while (queue.length > 0 && gaps.length < maxGaps) {
    const { epd, moves } = queue.shift()!;
    const node = rep.nodes[epd];
    const nodeMoves = node?.moves ?? [];

    if (turnOfEpd(epd) === rep.color && nodeMoves.length === 0) {
      const opening = index?.nameFor(moves);
      gaps.push({
        epd,
        moves,
        ...(opening ? { opening: { eco: opening.eco, name: opening.name } } : {}),
      });
      continue;
    }

    for (const m of nodeMoves) {
      if (!visited.has(m.resultEpd)) {
        visited.add(m.resultEpd);
        queue.push({ epd: m.resultEpd, moves: [...moves, m.san] });
      }
    }
  }

  return gaps;
}

/** Count reachable positions, user moves, opponent moves, and notes in a repertoire. */
export function countRepertoireStats(rep: Repertoire): {
  positions: number;
  userMoves: number;
  opponentMoves: number;
  notes: number;
} {
  const visited = new Set<string>([START_EPD]);
  const queue: string[] = [START_EPD];
  let positions = 0;
  let userMoves = 0;
  let opponentMoves = 0;
  let notes = 0;

  while (queue.length > 0) {
    const epd = queue.shift()!;
    const node = rep.nodes[epd];
    if (!node) continue;

    positions++;
    if (node.note) notes++;

    const isUserTurn = turnOfEpd(epd) === rep.color;
    for (const m of node.moves) {
      if (isUserTurn) userMoves++;
      else opponentMoves++;

      if (!visited.has(m.resultEpd)) {
        visited.add(m.resultEpd);
        queue.push(m.resultEpd);
      }
    }
  }

  return { positions, userMoves, opponentMoves, notes };
}
