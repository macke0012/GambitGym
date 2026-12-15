// PGN import and export for repertoires (supports variations and { position notes }).
import { Chess } from 'chess.js';
import type { PgnImportResult, Repertoire } from '../types';
import { START_EPD, START_FEN, toEpd } from './chess-utils';
import { addMoveToRepertoire, setPositionNote } from './repertoire';

function escapeComment(text: string): string {
  return text.replace(/[{}]/g, (ch) => (ch === '{' ? '(' : ')')).trim();
}

/**
 * Export a repertoire as a PGN string with variations and `{ comments }` for position notes.
 */
export function exportRepertoirePgn(rep: Repertoire): string {
  const headers = [
    `[Event "${rep.name.replace(/"/g, '\\"')}"]`,
    `[Site "Opening Trainer"]`,
    `[White "${rep.color === 'white' ? 'Repertoire' : '?'}"]`,
    `[Black "${rep.color === 'black' ? 'Repertoire' : '?'}"]`,
    `[Result "*"]`,
  ];

  const expanded = new Set<string>();
  const tokens: string[] = [];

  const rootNote = rep.nodes[START_EPD]?.note;
  if (rootNote) {
    tokens.push(`{${escapeComment(rootNote)}}`);
  }

  function formatMoveNumber(ply: number, isBlackContinuation: boolean): string {
    const fullMove = Math.floor(ply / 2) + 1;
    if (ply % 2 === 0) return `${fullMove}.`;
    return isBlackContinuation ? `${fullMove}...` : '';
  }

  function walkLine(epd: string, ply: number, needBlackNum: boolean): void {
    if (expanded.has(epd)) return;
    expanded.add(epd);

    const node = rep.nodes[epd];
    if (!node || node.moves.length === 0) return;

    const [main, ...alts] = node.moves;
    const num = formatMoveNumber(ply, needBlackNum);
    tokens.push(num ? `${num} ${main.san}` : main.san);

    const mainNote = rep.nodes[main.resultEpd]?.note;
    if (mainNote) {
      tokens.push(`{${escapeComment(mainNote)}}`);
    }

    for (const alt of alts) {
      const altTokens: string[] = [];
      const altNum = formatMoveNumber(ply, true);
      altTokens.push(`${altNum} ${alt.san}`);
      const altNote = rep.nodes[alt.resultEpd]?.note;
      if (altNote) {
        altTokens.push(`{${escapeComment(altNote)}}`);
      }

      const subTokensStart = tokens.length;
      walkLine(alt.resultEpd, ply + 1, Boolean(altNote));
      const subTokens = tokens.splice(subTokensStart);
      if (subTokens.length > 0) {
        altTokens.push(...subTokens);
      }
      tokens.push(`(${altTokens.join(' ')})`);
    }

    const forceBlackNum = alts.length > 0 || Boolean(mainNote);
    walkLine(main.resultEpd, ply + 1, forceBlackNum);
  }

  walkLine(START_EPD, 0, false);
  tokens.push('*');

  return `${headers.join('\n')}\n\n${tokens.join(' ')}\n`;
}

type Token =
  | { type: 'comment'; text: string }
  | { type: 'lparen' }
  | { type: 'rparen' }
  | { type: 'word'; value: string };

/** Strip PGN headers and tokenize movetext into comments, parens, and words. */
function tokenizePgn(pgn: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const len = pgn.length;

  while (i < len) {
    const ch = pgn[i];

    // Skip whitespace
    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    // Skip [Header "..."] tags (at line start or anywhere outside comments)
    if (ch === '[') {
      const end = pgn.indexOf(']', i);
      if (end === -1) break;
      i = end + 1;
      continue;
    }

    // Line comment starting with ;
    if (ch === ';') {
      const nl = pgn.indexOf('\n', i);
      i = nl === -1 ? len : nl + 1;
      continue;
    }

    // Brace comment { ... }
    if (ch === '{') {
      const end = pgn.indexOf('}', i + 1);
      if (end === -1) {
        tokens.push({ type: 'comment', text: pgn.slice(i + 1).trim() });
        break;
      }
      tokens.push({ type: 'comment', text: pgn.slice(i + 1, end).trim() });
      i = end + 1;
      continue;
    }

    if (ch === '(') {
      tokens.push({ type: 'lparen' });
      i++;
      continue;
    }

    if (ch === ')') {
      tokens.push({ type: 'rparen' });
      i++;
      continue;
    }

    // Word token
    let j = i;
    while (j < len && !/[\s{}()[\];]/.test(pgn[j])) {
      j++;
    }
    tokens.push({ type: 'word', value: pgn.slice(i, j) });
    i = j;
  }

  return tokens;
}

const RESULT_TOKENS = new Set(['1-0', '0-1', '1/2-1/2', '*']);

function cleanSan(raw: string): string | null {
  if (RESULT_TOKENS.has(raw)) return null;
  if (raw.startsWith('$')) return null; // NAG like $1
  // Strip leading move numbers like "1.", "1...", "12...Nf3"
  const strippedNum = raw.replace(/^\d+\.+/, '');
  if (!strippedNum) return null;
  // Strip trailing annotation glyphs (!, ?, !!, !?, ?!, ??)
  const cleaned = strippedNum.replace(/[!?]+$/, '');
  return cleaned || null;
}

/**
 * Import a PGN string (including nested variations and `{ comments }`) into a repertoire.
 */
export function importPgnIntoRepertoire(
  rep: Repertoire,
  pgn: string,
): { repertoire: Repertoire; result: PgnImportResult } {
  const tokens = tokenizePgn(pgn);
  let currentRep = rep;
  let addedMoves = 0;
  let addedNotes = 0;
  const errors: string[] = [];

  let cursor = 0;

  function parseLine(initialFen: string): void {
    const chess = new Chess(initialFen);
    let prevFen = initialFen;

    while (cursor < tokens.length) {
      const tok = tokens[cursor];

      if (tok.type === 'rparen') {
        cursor++;
        return;
      }

      if (tok.type === 'lparen') {
        cursor++;
        // Variations branch from the position *before* the last played move.
        parseLine(prevFen);
        continue;
      }

      if (tok.type === 'comment') {
        cursor++;
        if (tok.text) {
          const epd = toEpd(chess.fen());
          const existingNote = currentRep.nodes[epd]?.note;
          if (existingNote !== tok.text) {
            currentRep = setPositionNote(currentRep, epd, tok.text);
            if (!existingNote) addedNotes++;
          }
        }
        continue;
      }

      // Word token
      cursor++;
      if (RESULT_TOKENS.has(tok.value)) {
        // End of a game in multi-game PGN: reset to start if more tokens follow
        chess.load(START_FEN);
        prevFen = START_FEN;
        continue;
      }

      const san = cleanSan(tok.value);
      if (!san) continue;

      const beforeFen = chess.fen();
      try {
        const move = chess.move(san);
        prevFen = beforeFen;
        const res = addMoveToRepertoire(currentRep, beforeFen, move.san);
        if (res && res.added) {
          currentRep = res.repertoire;
          addedMoves++;
        }
      } catch {
        errors.push(`Illegal or unparseable move "${tok.value}"`);
      }
    }
  }

  parseLine(START_FEN);

  return {
    repertoire: currentRep,
    result: { addedMoves, addedNotes, errors },
  };
}
