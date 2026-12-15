import { Chess, type Color as ChessColor, type Move, type PieceSymbol, type Square } from 'chess.js';
import type {
  Color,
  EngineEval,
  GameReviewResult,
  MoveTier,
  OpeningIndex,
  ReviewedMove,
} from '../types';
import { START_FEN } from './chess-utils';
import { evalWinPercent, formatEval, getSharedEngine, type AnalyzeOptions } from './engine';
import { idbGet, idbSet } from './idb-cache';
import type { RecentGame } from './recent-games';

const REVIEW_CACHE_PREFIX = 'game-review:v1';
const REVIEW_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export const DEFAULT_REVIEW_DEPTH = 10;
export const DEEP_MOVE_DEPTH = 16;

const PIECE_VALUES: Record<PieceSymbol, number> = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 0,
};

const PIECE_NAMES: Record<PieceSymbol, string> = {
  p: 'pawn',
  n: 'knight',
  b: 'bishop',
  r: 'rook',
  q: 'queen',
  k: 'king',
};

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const;
const RANKS = ['1', '2', '3', '4', '5', '6', '7', '8'] as const;

const ORTHO_DIRS: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

const DIAG_DIRS: ReadonlyArray<readonly [number, number]> = [
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
];

export interface MoveTierMeta {
  tier: MoveTier;
  label: string;
  symbol: string;
  shortLabel: string;
}

export const TIER_ORDER: readonly MoveTier[] = [
  'brilliant',
  'great',
  'best',
  'excellent',
  'good',
  'book',
  'inaccuracy',
  'mistake',
  'miss',
  'blunder',
];

export const TIER_META: Record<MoveTier, MoveTierMeta> = {
  book: { tier: 'book', label: 'Book', symbol: 'Bk', shortLabel: 'Book' },
  brilliant: { tier: 'brilliant', label: 'Brilliant', symbol: '!!', shortLabel: 'Brilliant' },
  great: { tier: 'great', label: 'Great', symbol: '!', shortLabel: 'Great' },
  best: { tier: 'best', label: 'Best', symbol: '★', shortLabel: 'Best' },
  excellent: { tier: 'excellent', label: 'Excellent', symbol: '✓', shortLabel: 'Excellent' },
  good: { tier: 'good', label: 'Good', symbol: '·', shortLabel: 'Good' },
  inaccuracy: { tier: 'inaccuracy', label: 'Inaccuracy', symbol: '?!', shortLabel: 'Inacc.' },
  mistake: { tier: 'mistake', label: 'Mistake', symbol: '?', shortLabel: 'Mistake' },
  miss: { tier: 'miss', label: 'Miss', symbol: '✕', shortLabel: 'Miss' },
  blunder: { tier: 'blunder', label: 'Blunder', symbol: '??', shortLabel: 'Blunder' },
};

export function emptyTierCounts(): Record<MoveTier, number> {
  return {
    book: 0,
    brilliant: 0,
    great: 0,
    best: 0,
    excellent: 0,
    good: 0,
    inaccuracy: 0,
    mistake: 0,
    blunder: 0,
    miss: 0,
  };
}

export function moverWinPercent(ev: EngineEval, color: Color): number {
  const whitePct = evalWinPercent(ev);
  return color === 'white' ? whitePct : 100 - whitePct;
}

/** CAPS-style per-move accuracy on 0..100 from expected win% drop. */
export function moveAccuracyFromWinLoss(winLoss: number): number {
  const loss = Math.max(0, winLoss);
  const raw = 103.1668 * Math.exp(-0.04354 * loss) - 3.1669;
  return Math.max(0, Math.min(100, raw));
}

function toChessColor(color: Color): ChessColor {
  return color === 'white' ? 'w' : 'b';
}

function oppChessColor(c: ChessColor): ChessColor {
  return c === 'w' ? 'b' : 'w';
}

function applyUci(chess: Chess, uci: string): Move | null {
  if (!uci || uci.length < 4) return null;
  const from = uci.slice(0, 2);
  const to = uci.slice(2, 4);
  const promotion = uci.length > 4 ? uci[4] : undefined;
  try {
    return chess.move({ from, to, promotion });
  } catch {
    return null;
  }
}

/** Convert a UCI variation starting from `fen` into SAN notation (capped at `limit` plies). */
export function pvUciToSan(fen: string, pvUci: string[], limit = 6): string[] {
  if (!pvUci.length) return [];
  try {
    const chess = new Chess(fen);
    const out: string[] = [];
    for (const uci of pvUci.slice(0, limit)) {
      const m = applyUci(chess, uci);
      if (!m) break;
      out.push(m.san);
    }
    return out;
  } catch {
    return [];
  }
}

export function singleUciToSan(fen: string, uci: string): string {
  return pvUciToSan(fen, [uci], 1)[0] ?? uci;
}

/** Format SAN continuation list as inline numbered moves from `fenBefore`. */
export function formatVariation(fenStart: string, sans: string[]): string {
  if (!sans.length) return '';
  try {
    const chess = new Chess(fenStart);
    const parts: string[] = [];
    for (let i = 0; i < sans.length; i++) {
      const turn = chess.turn();
      const moveNum = chess.moveNumber();
      if (turn === 'w') {
        parts.push(`${moveNum}. ${sans[i]}`);
      } else if (i === 0) {
        parts.push(`${moveNum}...${sans[i]}`);
      } else {
        parts.push(sans[i]);
      }
      chess.move(sans[i]);
    }
    return parts.join(' ');
  } catch {
    return sans.join(' ');
  }
}

/** Detect whether `moveUci` sacrifices a non-pawn piece into capture without immediate material gain. */
export function detectMaterialSacrifice(
  fenBefore: string,
  moveUci: string,
): { isSacrifice: boolean; pieceName: string } {
  try {
    const chess = new Chess(fenBefore);
    const moved = applyUci(chess, moveUci);
    if (!moved || moved.piece === 'p' || moved.piece === 'k') {
      return { isSacrifice: false, pieceName: '' };
    }

    const moverColor = moved.color;
    const oppColor = oppChessColor(moverColor);
    const movedValue = PIECE_VALUES[moved.piece];
    const capturedValue = moved.captured ? PIECE_VALUES[moved.captured] : 0;

    if (capturedValue >= movedValue) {
      return { isSacrifice: false, pieceName: '' };
    }

    const oppAttackers = chess.attackers(moved.to, oppColor);
    if (oppAttackers.length === 0) {
      return { isSacrifice: false, pieceName: '' };
    }

    const defenders = chess.attackers(moved.to, moverColor);
    let cheapestAttackerVal = Infinity;
    for (const sq of oppAttackers) {
      const p = chess.get(sq);
      if (p) {
        const val = p.type === 'k' ? 99 : PIECE_VALUES[p.type];
        if (val < cheapestAttackerVal) cheapestAttackerVal = val;
      }
    }

    const undefendedPieceDrop = defenders.length === 0 && movedValue - capturedValue >= 2;
    const unfavorableExchange = movedValue - capturedValue >= cheapestAttackerVal + 1;
    if (undefendedPieceDrop || unfavorableExchange) {
      return { isSacrifice: true, pieceName: PIECE_NAMES[moved.piece] };
    }
    return { isSacrifice: false, pieceName: '' };
  } catch {
    return { isSacrifice: false, pieceName: '' };
  }
}

interface ForkDetection {
  pieceName: string;
  to: Square;
  targets: Array<{ pieceName: string; square: Square }>;
}

function detectFork(fenBeforeMove: string, moveUci: string): ForkDetection | null {
  try {
    const chess = new Chess(fenBeforeMove);
    const moved = applyUci(chess, moveUci);
    if (!moved || moved.piece === 'k') return null;

    const moverColor = moved.color;
    const oppColor = oppChessColor(moverColor);
    const moverVal = PIECE_VALUES[moved.piece];

    const targets: Array<{ pieceName: string; square: Square; priority: number }> = [];
    for (const file of FILES) {
      for (const rank of RANKS) {
        const sq = `${file}${rank}` as Square;
        const occupant = chess.get(sq);
        if (!occupant || occupant.color !== oppColor) continue;
        if (!chess.attackers(sq, moverColor).includes(moved.to)) continue;

        const targetVal = occupant.type === 'k' ? 10 : PIECE_VALUES[occupant.type];
        const isDefended = chess.attackers(sq, oppColor).length > 0;
        const valuable =
          occupant.type === 'k' || targetVal > moverVal || (!isDefended && targetVal >= 1);
        if (valuable && targetVal >= 1) {
          targets.push({ pieceName: PIECE_NAMES[occupant.type], square: sq, priority: targetVal });
        }
      }
    }

    if (targets.length < 2) return null;
    const highestPriority = Math.max(...targets.map((t) => t.priority));
    if (highestPriority < 3) return null;

    targets.sort((a, b) => b.priority - a.priority);
    return {
      pieceName: PIECE_NAMES[moved.piece],
      to: moved.to,
      targets: targets.slice(0, 2).map(({ pieceName, square }) => ({ pieceName, square })),
    };
  } catch {
    return null;
  }
}

interface PinSkewerDetection {
  kind: 'pin' | 'skewer';
  sliderName: string;
  frontName: string;
  frontSquare: Square;
  backName: string;
  backSquare: Square;
}

function detectPinOrSkewer(fenBeforeMove: string, moveUci: string): PinSkewerDetection | null {
  try {
    const chess = new Chess(fenBeforeMove);
    const moved = applyUci(chess, moveUci);
    if (!moved || (moved.piece !== 'b' && moved.piece !== 'r' && moved.piece !== 'q')) {
      return null;
    }

    const oppColor = oppChessColor(moved.color);
    const dirs =
      moved.piece === 'b'
        ? DIAG_DIRS
        : moved.piece === 'r'
          ? ORTHO_DIRS
          : [...ORTHO_DIRS, ...DIAG_DIRS];

    const startFile = FILES.indexOf(moved.to[0] as (typeof FILES)[number]);
    const startRank = RANKS.indexOf(moved.to[1] as (typeof RANKS)[number]);

    for (const [df, dr] of dirs) {
      let f = startFile + df;
      let r = startRank + dr;
      let first: { sq: Square; type: PieceSymbol; color: ChessColor } | null = null;

      while (f >= 0 && f < 8 && r >= 0 && r < 8) {
        const sq = `${FILES[f]}${RANKS[r]}` as Square;
        const p = chess.get(sq);
        if (p) {
          if (!first) {
            if (p.color !== oppColor) break;
            first = { sq, type: p.type, color: p.color };
          } else {
            if (p.color !== oppColor) break;
            const frontVal = first.type === 'k' ? 10 : PIECE_VALUES[first.type];
            const backVal = p.type === 'k' ? 10 : PIECE_VALUES[p.type];
            if (first.type !== 'k' && (p.type === 'k' || backVal >= frontVal + 2)) {
              return {
                kind: 'pin',
                sliderName: PIECE_NAMES[moved.piece],
                frontName: PIECE_NAMES[first.type],
                frontSquare: first.sq,
                backName: PIECE_NAMES[p.type],
                backSquare: sq,
              };
            }
            if (frontVal >= 5 && backVal >= 3 && frontVal > backVal) {
              return {
                kind: 'skewer',
                sliderName: PIECE_NAMES[moved.piece],
                frontName: PIECE_NAMES[first.type],
                frontSquare: first.sq,
                backName: PIECE_NAMES[p.type],
                backSquare: sq,
              };
            }
            break;
          }
        }
        f += df;
        r += dr;
      }
    }
    return null;
  } catch {
    return null;
  }
}

function pvMaterialGain(fen: string, pvUci: string[], side: ChessColor, maxPlies = 4): number {
  if (!pvUci.length) return 0;
  try {
    const chess = new Chess(fen);
    let score = 0;
    for (const uci of pvUci.slice(0, maxPlies)) {
      const m = applyUci(chess, uci);
      if (!m) break;
      let delta = m.captured ? PIECE_VALUES[m.captured] : 0;
      if (m.promotion) delta += PIECE_VALUES[m.promotion] - 1;
      score += m.color === side ? delta : -delta;
    }
    return score;
  } catch {
    return 0;
  }
}

function detectHangingAfterMove(
  fenAfter: string,
  moverColor: Color,
  refutationFirstUci: string,
): { pieceName: string; square: Square; immediatelyCaptured: boolean } | null {
  try {
    const chess = new Chess(fenAfter);
    const self = toChessColor(moverColor);
    const opp = oppChessColor(self);

    if (refutationFirstUci.length >= 4) {
      const capSq = refutationFirstUci.slice(2, 4) as Square;
      const victim = chess.get(capSq);
      if (victim && victim.color === self && victim.type !== 'p') {
        const selfDef = chess.attackers(capSq, self).length;
        if (selfDef === 0) {
          return {
            pieceName: PIECE_NAMES[victim.type],
            square: capSq,
            immediatelyCaptured: true,
          };
        }
      }
    }

    let worstHanging: { pieceName: string; square: Square; val: number } | null = null;
    for (const file of FILES) {
      for (const rank of RANKS) {
        const sq = `${file}${rank}` as Square;
        const p = chess.get(sq);
        if (!p || p.color !== self || p.type === 'p' || p.type === 'k') continue;
        if (chess.attackers(sq, opp).length > 0 && chess.attackers(sq, self).length === 0) {
          const val = PIECE_VALUES[p.type];
          if (!worstHanging || val > worstHanging.val) {
            worstHanging = { pieceName: PIECE_NAMES[p.type], square: sq, val };
          }
        }
      }
    }
    return worstHanging
      ? { pieceName: worstHanging.pieceName, square: worstHanging.square, immediatelyCaptured: false }
      : null;
  } catch {
    return null;
  }
}

export interface ClassifyTierParams {
  ply: number;
  bookEndPly: number;
  color: Color;
  playedUci: string;
  fenBefore: string;
  evalBefore: EngineEval;
  evalAfter: EngineEval;
  prevOpponentTier?: MoveTier;
}

/** Classify a single move into Chess.com-style tiers using win% loss and MultiPV gap. */
export function classifyMoveTier(params: ClassifyTierParams): {
  tier: MoveTier;
  winBefore: number;
  winAfter: number;
  winLoss: number;
} {
  const { ply, bookEndPly, color, playedUci, fenBefore, evalBefore, evalAfter, prevOpponentTier } =
    params;

  const winBefore = moverWinPercent(evalBefore, color);
  const winAfter = moverWinPercent(evalAfter, color);
  const winLoss = Math.max(0, winBefore - winAfter);

  if (ply <= bookEndPly) {
    return { tier: 'book', winBefore, winAfter, winLoss };
  }

  const bestUci = evalBefore.bestMoveUci;
  const secondLine = evalBefore.topLines && evalBefore.topLines.length >= 2 ? evalBefore.topLines[1] : null;
  const secondWin = secondLine
    ? moverWinPercent(
        {
          cp: secondLine.cp,
          mate: secondLine.mate,
          depth: secondLine.depth,
          bestMoveUci: secondLine.bestMoveUci,
          pvUci: secondLine.pvUci,
        },
        color,
      )
    : null;
  const secondBestGap = secondWin !== null ? Math.max(0, winBefore - secondWin) : 0;

  const moverSign = color === 'white' ? 1 : -1;
  const mateBeforeForMover =
    evalBefore.mate !== null && evalBefore.mate * moverSign > 0 ? Math.abs(evalBefore.mate) : null;
  const mateAfterForMover =
    evalAfter.mate !== null && evalAfter.mate * moverSign > 0 ? Math.abs(evalAfter.mate) : null;
  const mateAfterAgainstMover =
    evalAfter.mate !== null && evalAfter.mate * moverSign < 0 ? Math.abs(evalAfter.mate) : null;
  const mateBeforeAgainstMover =
    evalBefore.mate !== null && evalBefore.mate * moverSign < 0 ? Math.abs(evalBefore.mate) : null;

  if (mateBeforeAgainstMover === null && mateAfterAgainstMover !== null) {
    return { tier: 'blunder', winBefore, winAfter, winLoss };
  }

  if (playedUci === bestUci || winLoss <= 1.2) {
    const sac = detectMaterialSacrifice(fenBefore, playedUci);
    if (sac.isSacrifice && winBefore < 92 && winAfter >= 45) {
      return { tier: 'brilliant', winBefore, winAfter, winLoss };
    }
    const swungGame = secondWin !== null && secondWin < 45 && winAfter >= 55;
    if (secondBestGap >= 12 || swungGame) {
      return { tier: 'great', winBefore, winAfter, winLoss };
    }
    return { tier: 'best', winBefore, winAfter, winLoss };
  }

  if (mateBeforeForMover !== null && mateAfterForMover === null && winAfter < 85) {
    return { tier: 'miss', winBefore, winAfter, winLoss };
  }

  if (winLoss <= 5) {
    return { tier: 'excellent', winBefore, winAfter, winLoss };
  }
  if (winLoss <= 10) {
    return { tier: 'good', winBefore, winAfter, winLoss };
  }
  if (winLoss <= 20) {
    return { tier: 'inaccuracy', winBefore, winAfter, winLoss };
  }

  const oppGaveOpportunity =
    prevOpponentTier === 'blunder' || prevOpponentTier === 'mistake' || prevOpponentTier === 'miss';
  if (oppGaveOpportunity && winBefore >= 65 && winAfter >= 42 && winLoss >= 16) {
    return { tier: 'miss', winBefore, winAfter, winLoss };
  }

  if (winLoss <= 30) {
    return { tier: 'mistake', winBefore, winAfter, winLoss };
  }
  return { tier: 'blunder', winBefore, winAfter, winLoss };
}

export interface ExplainMoveParams {
  tier: MoveTier;
  color: Color;
  san: string;
  from: string;
  to: string;
  fenBefore: string;
  fenAfter: string;
  evalBefore: EngineEval;
  evalAfter: EngineEval;
  winLoss: number;
  bestMoveSan: string;
  bestPvSan: string[];
  refutationPvSan: string[];
  openingLabel?: string;
}

/** Generate a concrete chess explanation telling *why* the move received its tier. */
export function buildMoveExplanation(params: ExplainMoveParams): {
  headline: string;
  explanation: string;
  tacticalTags: string[];
} {
  const {
    tier,
    color,
    san,
    fenBefore,
    fenAfter,
    evalBefore,
    evalAfter,
    winLoss,
    bestMoveSan,
    bestPvSan,
    refutationPvSan,
    openingLabel,
  } = params;

  const self = toChessColor(color);
  const opp = oppChessColor(self);
  const moverSign = color === 'white' ? 1 : -1;
  const oppLabel = color === 'white' ? 'Black' : 'White';
  const tags: string[] = [];

  if (tier === 'book') {
    return {
      headline: 'Opening theory',
      explanation: openingLabel
        ? `Follows established theory in the ${openingLabel}.`
        : 'Follows established opening theory.',
      tacticalTags: ['Theory'],
    };
  }

  const evalBeforeStr = formatEval(evalBefore);
  const evalAfterStr = formatEval(evalAfter);
  const bestLineStr = formatVariation(fenBefore, bestPvSan.slice(0, 4));
  const refLineStr = formatVariation(fenAfter, refutationPvSan.slice(0, 4));

  const mateBeforeForSelf =
    evalBefore.mate !== null && evalBefore.mate * moverSign > 0 ? Math.abs(evalBefore.mate) : null;
  const mateAfterAgainstSelf =
    evalAfter.mate !== null && evalAfter.mate * moverSign < 0 ? Math.abs(evalAfter.mate) : null;
  const mateBeforeAgainstSelf =
    evalBefore.mate !== null && evalBefore.mate * moverSign < 0 ? Math.abs(evalBefore.mate) : null;

  const secondLine = evalBefore.topLines && evalBefore.topLines.length >= 2 ? evalBefore.topLines[1] : null;
  const secondSan = secondLine ? singleUciToSan(fenBefore, secondLine.bestMoveUci) : null;

  if (tier === 'brilliant') {
    const sac = detectMaterialSacrifice(fenBefore, evalBefore.bestMoveUci);
    tags.push('Sacrifice');
    return {
      headline: sac.pieceName ? `Brilliant ${sac.pieceName} sacrifice` : 'Brilliant sacrifice',
      explanation: `${san} sacrifices the ${sac.pieceName || 'piece'} cleanly (${evalAfterStr})${bestLineStr ? ` — best continuation: ${bestLineStr}` : ''}.`,
      tacticalTags: tags,
    };
  }

  if (tier === 'great') {
    tags.push('Only move');
    return {
      headline: 'Only move that holds',
      explanation: `${san} finds the critical resource (${evalAfterStr}).${secondSan ? ` Alternative ${secondSan} drops the advantage.` : ''}`,
      tacticalTags: tags,
    };
  }

  if (tier === 'best' || tier === 'excellent' || tier === 'good') {
    let playedVerb = 'maintains a solid position';
    try {
      const c = new Chess(fenBefore);
      const m = c.move(san);
      if (m.san === 'O-O' || m.san === 'O-O-O') playedVerb = 'castles to get the king safe';
      else if (c.isCheck()) playedVerb = 'delivers check while keeping control';
      else if (m.captured) playedVerb = `captures the ${PIECE_NAMES[m.captured]} on ${m.to}`;
    } catch {
      // keep default
    }
    const baseDesc =
      tier === 'best'
        ? `Best move — ${playedVerb} (${evalAfterStr}).`
        : `${TIER_META[tier].label} move (${evalAfterStr}, -${Math.round(winLoss)}% win chance).`;
    const altNote =
      tier !== 'best' && bestMoveSan && bestMoveSan !== san
        ? ` Engine slightly preferred ${bestMoveSan}${bestLineStr ? ` (${bestLineStr})` : ''}.`
        : bestLineStr
          ? ` Continuation: ${bestLineStr}.`
          : '';
    return {
      headline:
        tier === 'best' ? 'Top engine choice' : `${TIER_META[tier].label} move`,
      explanation: `${baseDesc}${altNote}`,
      tacticalTags: [],
    };
  }

  // Inaccuracy, Mistake, Blunder, or Miss: inspect concrete tactical & positional reasons.
  const reasons: string[] = [];

  if (mateAfterAgainstSelf !== null && mateBeforeAgainstSelf === null) {
    tags.push('Mate threat');
    reasons.push(
      `walks into forced mate in ${mateAfterAgainstSelf}${refLineStr ? ` (${refLineStr})` : ''}`,
    );
  } else if (mateBeforeForSelf !== null) {
    tags.push('Missed mate');
    reasons.push(
      `misses a forced mate in ${mateBeforeForSelf} starting with ${bestMoveSan || 'the best move'}${bestLineStr ? ` (${bestLineStr})` : ''}`,
    );
  }

  const refFirstUci = evalAfter.bestMoveUci ?? '';
  const bestFirstUci = evalBefore.bestMoveUci ?? '';

  const refFork = refFirstUci ? detectFork(fenAfter, refFirstUci) : null;
  if (refFork) {
    tags.push('Fork');
    const [t1, t2] = refFork.targets;
    reasons.push(
      `allows a ${refFork.pieceName} fork with ${refutationPvSan[0] ?? refFirstUci} attacking your ${t1.pieceName} on ${t1.square} and ${t2.pieceName} on ${t2.square}`,
    );
  }

  const refPin = refFirstUci ? detectPinOrSkewer(fenAfter, refFirstUci) : null;
  if (refPin && !refFork) {
    tags.push(refPin.kind === 'pin' ? 'Pin' : 'Skewer');
    reasons.push(
      `runs into a ${refPin.kind} with ${refutationPvSan[0] ?? refFirstUci}, tying your ${refPin.frontName} on ${refPin.frontSquare} to your ${refPin.backName} on ${refPin.backSquare}`,
    );
  }

  const hanging = detectHangingAfterMove(fenAfter, color, refFirstUci);
  if (hanging && !refFork) {
    tags.push('Hanging piece');
    if (hanging.immediatelyCaptured && refutationPvSan[0]) {
      reasons.push(
        `leaves your ${hanging.pieceName} on ${hanging.square} undefended — ${oppLabel} wins it with ${refutationPvSan[0]}`,
      );
    } else {
      reasons.push(`leaves the ${hanging.pieceName} on ${hanging.square} undefended`);
    }
  }

  const refMatLoss = pvMaterialGain(fenAfter, evalAfter.pvUci, opp, 4);
  if (refMatLoss >= 2 && reasons.length === 0) {
    tags.push('Drops material');
    reasons.push(
      `loses material after ${refLineStr || refutationPvSan[0] || oppLabel + "'s reply"}`,
    );
  }

  // Missed opportunity on our own best move (especially for 'miss' or tactical blind spots)
  const missedFork = bestFirstUci ? detectFork(fenBefore, bestFirstUci) : null;
  const missedPin = bestFirstUci ? detectPinOrSkewer(fenBefore, bestFirstUci) : null;
  const bestMatGain = pvMaterialGain(fenBefore, evalBefore.pvUci, self, 4);

  if (missedFork && reasons.length === 0) {
    tags.push('Missed fork');
    const [t1, t2] = missedFork.targets;
    reasons.push(
      `misses a ${missedFork.pieceName} fork with ${bestMoveSan}, hitting ${t1.pieceName} (${t1.square}) and ${t2.pieceName} (${t2.square})`,
    );
  } else if (missedPin && reasons.length === 0) {
    tags.push(`Missed ${missedPin.kind}`);
    reasons.push(
      `misses a ${missedPin.kind} with ${bestMoveSan} targeting ${missedPin.frontSquare} and ${missedPin.backSquare}`,
    );
  } else if (bestMatGain >= 2 && (tier === 'miss' || reasons.length === 0)) {
    tags.push('Missed tactic');
    reasons.push(
      `misses a tactical shot starting with ${bestMoveSan} that wins material${bestLineStr ? ` (${bestLineStr})` : ''}`,
    );
  }

  // Check if refutation starts with check or pawn promotion
  if (reasons.length === 0 && refutationPvSan[0]?.includes('+')) {
    tags.push('King safety');
    reasons.push(
      `weakens king safety, giving ${oppLabel} a strong checking sequence (${refLineStr})`,
    );
  } else if (reasons.length === 0 && refutationPvSan.some((m) => m.includes('='))) {
    tags.push('Passed pawn');
    reasons.push(`allows a dangerous pawn promotion sequence (${refLineStr})`);
  }

  let headline = `${TIER_META[tier].label}`;
  if (tags.length > 0) {
    headline = `${TIER_META[tier].label} · ${tags[0]}`;
  } else if (tier === 'miss') {
    headline = 'Missed opportunity';
  }

  const reasonSentence =
    reasons.length > 0
      ? `${san} ${reasons[0]}.`
      : `${san} drops evaluation from ${evalBeforeStr} to ${evalAfterStr} (-${Math.round(winLoss)}% win chance)${refLineStr ? ` after ${refLineStr}` : ''}.`;

  const betterPart =
    bestMoveSan && bestMoveSan !== san && !reasonSentence.includes(bestMoveSan)
      ? ` Better was ${bestMoveSan}${bestLineStr ? ` (${bestLineStr})` : ''}.`
      : '';

  return {
    headline,
    explanation: `${reasonSentence}${betterPart}`,
    tacticalTags: tags,
  };
}

/** Parse arbitrary PGN text into a `RecentGame` so users can review pasted games in My Games. */
export function parsePgnGame(
  pgnText: string,
  index: OpeningIndex,
  userColor?: Color,
): RecentGame {
  const trimmed = pgnText.trim();
  if (!trimmed) {
    throw new Error('Paste a valid PGN before running a review.');
  }
  const chess = new Chess();
  try {
    chess.loadPgn(trimmed);
  } catch {
    throw new Error('Could not parse PGN — check move formatting and try again.');
  }
  const moves = chess.history();
  if (moves.length === 0) {
    throw new Error('No moves found in that PGN.');
  }

  const headers = chess.header();
  const whiteName = headers.White && headers.White !== '?' ? headers.White : 'White';
  const blackName = headers.Black && headers.Black !== '?' ? headers.Black : 'Black';
  const color: Color = userColor ?? 'white';
  const resTag = headers.Result;
  let result: RecentGame['result'] = 'draw';
  if (resTag === '1-0') result = color === 'white' ? 'win' : 'loss';
  else if (resTag === '0-1') result = color === 'black' ? 'win' : 'loss';

  let hash = 5381;
  for (let i = 0; i < trimmed.length; i++) {
    hash = ((hash << 5) + hash + trimmed.charCodeAt(i)) | 0;
  }

  const matched = index.nameFor(moves);
  return {
    id: `pgn-${Math.abs(hash).toString(36)}`,
    platform: 'lichess',
    url: '',
    playedAt: Date.now(),
    speed: headers.TimeControl || 'PGN',
    rated: false,
    userColor: color,
    opponentName: color === 'white' ? blackName : whiteName,
    result,
    moves,
    opening: matched,
    fallbackOpeningName: headers.Opening || headers.ECO || undefined,
  };
}

export interface ReviewGameOptions {
  depth?: number;
  analyzeFn?: (fen: string, opts?: AnalyzeOptions) => Promise<EngineEval>;
  signal?: AbortSignal;
  skipCache?: boolean;
  onProgress?: (done: number, total: number, moves: ReviewedMove[]) => void;
}

function summarizeMoves(
  gameId: string,
  depth: number,
  moves: ReviewedMove[],
): GameReviewResult {
  const whiteCounts = emptyTierCounts();
  const blackCounts = emptyTierCounts();
  const whiteAccs: number[] = [];
  const blackAccs: number[] = [];

  for (const m of moves) {
    if (m.color === 'white') {
      whiteCounts[m.tier]++;
      if (m.tier !== 'book') whiteAccs.push(moveAccuracyFromWinLoss(m.winLoss));
    } else {
      blackCounts[m.tier]++;
      if (m.tier !== 'book') blackAccs.push(moveAccuracyFromWinLoss(m.winLoss));
    }
  }

  const avg = (arr: number[]) =>
    arr.length === 0 ? 100 : Math.round((arr.reduce((a, b) => a + b, 0) / arr.length) * 10) / 10;

  return {
    gameId,
    depth,
    whiteAccuracy: avg(whiteAccs),
    blackAccuracy: avg(blackAccs),
    whiteCounts,
    blackCounts,
    moves,
    completedAt: Date.now(),
  };
}

function buildMoveRecord(params: {
  ply: number;
  move: Move;
  bookEndPly: number;
  fenBefore: string;
  fenAfter: string;
  evalBefore: EngineEval;
  evalAfter: EngineEval;
  prevOpponentTier?: MoveTier;
  openingLabel?: string;
}): ReviewedMove {
  const { ply, move, bookEndPly, fenBefore, fenAfter, evalBefore, evalAfter, prevOpponentTier, openingLabel } =
    params;
  const color: Color = move.color === 'w' ? 'white' : 'black';
  const uci = `${move.from}${move.to}${move.promotion ?? ''}`;

  const { tier, winBefore, winAfter, winLoss } = classifyMoveTier({
    ply,
    bookEndPly,
    color,
    playedUci: uci,
    fenBefore,
    evalBefore,
    evalAfter,
    prevOpponentTier,
  });

  const bestMoveUci = evalBefore.bestMoveUci || uci;
  const bestMoveSan = bestMoveUci ? singleUciToSan(fenBefore, bestMoveUci) : move.san;
  const bestPvSan = pvUciToSan(fenBefore, evalBefore.pvUci, 6);
  const refutationPvSan = pvUciToSan(fenAfter, evalAfter.pvUci, 6);

  const { headline, explanation, tacticalTags } = buildMoveExplanation({
    tier,
    color,
    san: move.san,
    from: move.from,
    to: move.to,
    fenBefore,
    fenAfter,
    evalBefore,
    evalAfter,
    winLoss,
    bestMoveSan,
    bestPvSan,
    refutationPvSan,
    openingLabel,
  });

  return {
    ply,
    moveNumber: Math.ceil(ply / 2),
    color,
    san: move.san,
    uci,
    from: move.from,
    to: move.to,
    fenBefore,
    fenAfter,
    tier,
    evalBefore,
    evalAfter,
    winBefore,
    winAfter,
    winLoss,
    bestMoveUci,
    bestMoveSan,
    bestPvSan,
    refutationPvSan,
    headline,
    explanation,
    tacticalTags,
  };
}

/** Check IndexedDB cache for a completed review of `gameId` at `depth`. */
export async function getCachedGameReview(
  gameId: string,
  depth = DEFAULT_REVIEW_DEPTH,
): Promise<GameReviewResult | null> {
  const key = `${REVIEW_CACHE_PREFIX}:${gameId}:${depth}`;
  return (await idbGet<GameReviewResult>(key)) ?? null;
}

/** Run full-game review (book match + queued Stockfish MultiPV 2 scan + explanations). */
export async function reviewGame(
  game: RecentGame,
  opts: ReviewGameOptions = {},
): Promise<GameReviewResult> {
  const depth = opts.depth ?? DEFAULT_REVIEW_DEPTH;
  const analyzeFn = opts.analyzeFn ?? ((fen, o) => getSharedEngine().analyze(fen, o));

  if (!opts.skipCache) {
    const cached = await getCachedGameReview(game.id, depth);
    if (cached && cached.moves.length === game.moves.length) {
      return cached;
    }
  }

  const chess = new Chess(START_FEN);
  const fens: string[] = [chess.fen()];
  const chessMoves: Move[] = [];
  for (const san of game.moves) {
    const moved = chess.move(san);
    chessMoves.push(moved);
    fens.push(chess.fen());
  }

  const totalPlies = chessMoves.length;
  const bookEndPly = Math.min(game.opening?.moves.length ?? 0, totalPlies);
  const openingLabel = game.opening
    ? `${game.opening.eco} ${game.opening.name}`
    : game.fallbackOpeningName;

  const evals: Array<EngineEval | undefined> = new Array(totalPlies + 1);
  const reviewedMoves: ReviewedMove[] = [];

  const neutralBookEval: EngineEval = {
    cp: 20,
    mate: null,
    depth: 0,
    bestMoveUci: '',
    pvUci: [],
  };

  for (let ply = 1; ply <= bookEndPly; ply++) {
    reviewedMoves.push(
      buildMoveRecord({
        ply,
        move: chessMoves[ply - 1],
        bookEndPly,
        fenBefore: fens[ply - 1],
        fenAfter: fens[ply],
        evalBefore: neutralBookEval,
        evalAfter: neutralBookEval,
        openingLabel,
      }),
    );
  }

  const startEvalIdx = Math.min(bookEndPly, totalPlies);
  const totalPositions = totalPlies - startEvalIdx + 1;
  let donePositions = 0;

  if (bookEndPly > 0) {
    opts.onProgress?.(0, totalPositions, [...reviewedMoves]);
  }

  for (let i = startEvalIdx; i <= totalPlies; i++) {
    if (opts.signal?.aborted) {
      throw new DOMException('Game review aborted', 'AbortError');
    }

    evals[i] = await analyzeFn(fens[i], {
      depth,
      multiPv: 2,
      signal: opts.signal,
    });
    donePositions++;

    if (i > bookEndPly) {
      const ply = i;
      const prevTier = reviewedMoves[reviewedMoves.length - 1]?.tier;
      reviewedMoves.push(
        buildMoveRecord({
          ply,
          move: chessMoves[ply - 1],
          bookEndPly,
          fenBefore: fens[ply - 1],
          fenAfter: fens[ply],
          evalBefore: evals[ply - 1] ?? neutralBookEval,
          evalAfter: evals[ply] ?? neutralBookEval,
          prevOpponentTier: prevTier,
          openingLabel,
        }),
      );
    }

    opts.onProgress?.(donePositions, totalPositions, [...reviewedMoves]);
  }

  const summary = summarizeMoves(game.id, depth, reviewedMoves);
  void idbSet(`${REVIEW_CACHE_PREFIX}:${game.id}:${depth}`, summary, REVIEW_CACHE_TTL_MS);
  return summary;
}

/** Re-analyze a single move at higher depth (`DEEP_MOVE_DEPTH`) and refresh its tier & explanation. */
export async function deepenReviewedMove(
  review: GameReviewResult,
  ply: number,
  opts: {
    bookEndPly?: number;
    depth?: number;
    analyzeFn?: (fen: string, opts?: AnalyzeOptions) => Promise<EngineEval>;
    signal?: AbortSignal;
  } = {},
): Promise<GameReviewResult> {
  const target = review.moves.find((m) => m.ply === ply);
  if (!target) return review;

  const depth = opts.depth ?? DEEP_MOVE_DEPTH;
  const analyzeFn = opts.analyzeFn ?? ((fen, o) => getSharedEngine().analyze(fen, o));

  const evalBefore = await analyzeFn(target.fenBefore, { depth, multiPv: 2, signal: opts.signal });
  const evalAfter = await analyzeFn(target.fenAfter, { depth, multiPv: 2, signal: opts.signal });

  const chess = new Chess(target.fenBefore);
  const move = chess.move(target.san);
  const prevTier = ply > 1 ? review.moves[ply - 2]?.tier : undefined;

  const updatedMove = buildMoveRecord({
    ply,
    move,
    bookEndPly: opts.bookEndPly ?? 0,
    fenBefore: target.fenBefore,
    fenAfter: target.fenAfter,
    evalBefore,
    evalAfter,
    prevOpponentTier: prevTier,
  });

  const nextMoves = review.moves.map((m) => (m.ply === ply ? updatedMove : m));
  const summary = summarizeMoves(review.gameId, review.depth, nextMoves);
  void idbSet(`${REVIEW_CACHE_PREFIX}:${review.gameId}:${review.depth}`, summary, REVIEW_CACHE_TTL_MS);
  return summary;
}
