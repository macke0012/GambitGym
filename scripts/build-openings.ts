/**
 * Build the precomputed opening tree from the Lichess chess-openings TSV files.
 *
 *   tsx scripts/build-openings.ts <input-dir> <output.json>
 *
 * Every line is replayed with chess.js (an illegal or malformed line aborts the build), every
 * position along every line is keyed by EPD (so transpositions merge), and the tree is written as
 * compact JSON (format: RawOpeningsData in src/lib/openings.ts) that the app indexes without
 * replaying any moves. The output is decoded again with buildIndex() and checked against the
 * chess.js results before the script reports success.
 */
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Chess } from 'chess.js';
import { START_EPD, toEpd } from '../src/lib/chess-utils.ts';
import { buildIndex, pgnToSan, sanKey, PATH_ALPHABET, type RawOpeningsData } from '../src/lib/openings.ts';

interface Row {
  eco: string;
  name: string;
  /** Canonical SAN (as chess.js writes it). */
  moves: string[];
  /** Position index after each move. */
  path: number[];
}

interface Edge {
  to: number;
  san: string;
  weight: number;
}

function fail(message: string): never {
  console.error(`build-openings: ${message}`);
  process.exit(1);
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const [inputDir, outputPath] = process.argv.slice(2);
if (!inputDir || !outputPath) fail('usage: tsx scripts/build-openings.ts <input-dir> <output.json>');

const files = readdirSync(inputDir)
  .filter((f) => f.endsWith('.tsv'))
  .sort();
if (files.length === 0) fail(`no .tsv files in ${inputDir}`);

const positions: string[] = [START_EPD];
const parentOf: number[] = [-1]; // the position a position was first reached from
const positionIndex = new Map<string, number>([[START_EPD, 0]]);
const edges = new Map<number, Map<string, Edge>>(); // from -> san -> edge
const rows: Row[] = [];
let sanRewrites = 0;
const sanRewriteExamples: string[] = [];

function positionId(epd: string, from: number): number {
  let id = positionIndex.get(epd);
  if (id === undefined) {
    id = positions.length;
    positions.push(epd);
    parentOf.push(from);
    positionIndex.set(epd, id);
  }
  return id;
}

// 1. Parse and replay every line.
for (const file of files) {
  const lines = readFileSync(join(inputDir, file), 'utf8').split(/\r?\n/);
  lines.forEach((line, i) => {
    const where = `${file}:${i + 1}`;
    if (line.trim() === '') return;
    const cols = line.split('\t');
    if (i === 0 && cols[0] === 'eco') return; // header
    if (cols.length !== 3) fail(`${where}: expected 3 tab-separated columns, got ${cols.length}`);
    const eco = cols[0].trim();
    const name = cols[1].trim().normalize('NFC');
    const sans = pgnToSan(cols[2]);
    if (!/^[A-E]\d\d$/.test(eco)) fail(`${where}: bad ECO code "${eco}"`);
    if (!name) fail(`${where}: empty name`);
    if (sans.length === 0) fail(`${where}: no moves in "${cols[2]}"`);

    const game = new Chess();
    const moves: string[] = [];
    const path: number[] = [];
    let from = 0;
    for (const san of sans) {
      let canonical: string;
      try {
        canonical = game.move(san).san;
      } catch {
        fail(`${where}: illegal move "${san}" after "${moves.join(' ')}" in ${name}`);
      }
      if (sanKey(canonical) !== sanKey(san)) {
        sanRewrites++;
        if (sanRewriteExamples.length < 5) sanRewriteExamples.push(`${where}: ${san} -> ${canonical}`);
      }
      const to = positionId(toEpd(game.fen()), from);
      moves.push(canonical);
      path.push(to);
      let out = edges.get(from);
      if (!out) edges.set(from, (out = new Map()));
      if (!out.has(canonical)) out.set(canonical, { to, san: canonical, weight: 0 });
      from = to;
    }
    rows.push({ eco, name, moves, path });
  });
}

// 2. Weight = number of named lines that traverse the edge (each line counted once per edge).
for (const row of rows) {
  const seen = new Set<string>();
  let from = 0;
  row.moves.forEach((san, i) => {
    const key = `${from} ${san}`;
    if (!seen.has(key)) {
      seen.add(key);
      edges.get(from)!.get(san)!.weight++;
    }
    from = row.path[i];
  });
}

// 3. Continuations per position: highest weight first, then SAN (deterministic).
const sortedEdges: Edge[][] = positions.map((_, i) =>
  [...(edges.get(i)?.values() ?? [])].sort((a, b) => b.weight - a.weight || cmp(a.san, b.san)),
);
const maxFanOut = Math.max(...sortedEdges.map((list) => list.length));
if (maxFanOut > PATH_ALPHABET.length) fail(`a position has ${maxFanOut} continuations; path alphabet too small`);
const next = sortedEdges.map((list) => list.flatMap((e) => [e.san, e.to, e.weight]));

// 4. Positions, delta-encoded against the position they were first reached from (always a lower
//    index): "<parent base36> [<castling or '='> <ep>] <rank index><rank>..." where the bracketed
//    pair is omitted when castling rights are unchanged and there is no ep square. Side to move
//    always flips. See decodePositions() in src/lib/openings.ts.
const encodedPositions = positions.map((epd, i) => {
  if (i === 0) return epd;
  const [board, , castling, ep] = epd.split(' ');
  const [parentBoard, , parentCastling] = positions[parentOf[i]].split(' ');
  const parentRanks = parentBoard.split('/');
  const changes = board
    .split('/')
    .map((r, k) => (r === parentRanks[k] ? '' : `${k}${r}`))
    .filter(Boolean);
  const flags = castling === parentCastling && ep === '-' ? [] : [castling === parentCastling ? '=' : castling, ep];
  return [parentOf[i].toString(36), ...flags, ...changes].join(' ');
});

// 5. Openings, sorted by ECO, then move count, then name, then moves; grouped by ECO, names split
//    into a shared family table + variation, moves stored as a path of continuation indexes (one
//    PATH_ALPHABET char per move).
rows.sort(
  (a, b) =>
    cmp(a.eco, b.eco) ||
    a.moves.length - b.moves.length ||
    cmp(a.name, b.name) ||
    cmp(a.moves.join(' '), b.moves.join(' ')),
);
const families: string[] = [];
const familyIndex = new Map<string, number>();
const openings: RawOpeningsData['openings'] = {};
for (const row of rows) {
  const colon = row.name.indexOf(':');
  const family = colon < 0 ? row.name : row.name.slice(0, colon);
  const variation = colon < 0 ? '' : row.name.slice(colon + 1).trim();
  if ((variation ? `${family}: ${variation}` : family) !== row.name) fail(`cannot split name "${row.name}"`);
  let f = familyIndex.get(family);
  if (f === undefined) {
    f = families.length;
    families.push(family);
    familyIndex.set(family, f);
  }
  let from = 0;
  const path = row.moves
    .map((san) => {
      const k = sortedEdges[from].findIndex((e) => e.san === san);
      from = sortedEdges[from][k].to;
      return PATH_ALPHABET[k];
    })
    .join('');
  (openings[row.eco] ??= []).push([f, variation, path]);
}

const data: RawOpeningsData = { v: 3, positions: encodedPositions, next, families, openings };

// 6. Round-trip check: decode with the app's own code and compare with chess.js.
const index = buildIndex(JSON.parse(JSON.stringify(data)) as RawOpeningsData);
const expected = new Map(rows.map((r) => [`${r.eco}\t${r.name}\t${r.moves.join(' ')}`, positions[r.path[r.path.length - 1]]]));
if (expected.size !== rows.length || index.openings.length !== rows.length) fail('round-trip: opening count differs');
for (const o of index.openings) {
  const epd = expected.get(`${o.eco}\t${o.name}\t${o.moves.join(' ')}`);
  if (epd === undefined || epd !== o.epd) fail(`round-trip: ${o.name} (${o.moves.join(' ')}) decoded wrongly`);
}
positions.forEach((epd, i) => {
  const got = index.continuations(epd);
  if (got.length !== sortedEdges[i].length) fail(`round-trip: continuation count differs at ${epd}`);
  got.forEach((c, k) => {
    const e = sortedEdges[i][k];
    if (c.san !== e.san || c.weight !== e.weight || c.resultEpd !== positions[e.to]) {
      fail(`round-trip: continuation ${e.san} from ${epd} decoded wrongly`);
    }
  });
});

mkdirSync(dirname(outputPath), { recursive: true });
const json = JSON.stringify(data);
writeFileSync(outputPath, json + '\n');

// Report.
const edgeCount = sortedEdges.reduce((n, list) => n + list.length, 0);
const moveCount = rows.reduce((n, r) => n + r.moves.length, 0);
const revisits = rows.filter((r) => new Set([0, ...r.path]).size !== r.path.length + 1).length;
console.log(
  `build-openings: ${rows.length} lines (${moveCount} moves) from ${files.length} files -> ` +
    `${positions.length} positions, ${edgeCount} edges; ${(Buffer.byteLength(json) / 1024).toFixed(0)} KiB -> ${outputPath} (round-trip OK)`,
);
if (sanRewrites) {
  console.log(`  ${sanRewrites} SAN tokens normalised to chess.js form, e.g. ${sanRewriteExamples.join('; ')}`);
}
if (revisits) console.log(`  note: ${revisits} lines revisit a position`);
