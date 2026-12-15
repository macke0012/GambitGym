// Curated starter repertoire templates and instantiation helper.
import type { Color, Repertoire } from '../types';
import { createRepertoire } from './repertoire';
import { importPgnIntoRepertoire } from './repertoire-pgn';

export interface StarterRepertoireTemplate {
  id: string;
  name: string;
  color: Color;
  tagline: string;
  ecoRange: string;
  pgn: string;
}

export const STARTER_TEMPLATES: readonly StarterRepertoireTemplate[] = [
  {
    id: 'e4-aggressive',
    name: '1. e4 Aggressive (Italian & Open Sicilian)',
    color: 'white',
    tagline: 'Active piece play with the Italian Game, Two Knights Attack, and Open Sicilian.',
    ecoRange: 'B20–C59',
    pgn: [
      '1. e4 {Claim the center and open lines for the queen and bishop.}',
      'e5',
      '(1... c5 {Sicilian Defense: fight immediately for the center with d4.}',
      '2. Nf3 d6',
      '(2... Nc6 3. d4 cxd4 4. Nxd4 {Open Sicilian vs 2...Nc6: central knight and rapid development.})',
      '3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6 {Najdorf Sicilian: prepare the English Attack.}',
      '6. Be3 {Support d4 and prepare f3, Qd2, and O-O-O.})',
      '2. Nf3 Nc6 3. Bc4 {Italian Game: target f7 and control d5.}',
      'Bc5 {Giuoco Piano: challenge the center with c3 and d4.}',
      '(3... Nf6 4. Ng5 {Knight Attack: put immediate pressure on f7.}',
      'd5 5. exd5 Na5 6. Bb5+ c6 7. dxc6 bxc6',
      '8. Be2 {Retreat cleanly while keeping the extra pawn and attacking chances.})',
      '4. c3 Nf6 5. d4 exd4 6. cxd4 Bb4+ 7. Bd2 Bxd2+',
      '8. Nbxd2 {Classic Italian center: strong pawn duo on d4/e4 and active pieces.}',
    ].join(' '),
  },
  {
    id: 'london-system',
    name: 'London System (1. d4)',
    color: 'white',
    tagline: 'A rock-solid, low-theory 1. d4 setup with Bf4 against ...d5 and ...Nf6/...g6.',
    ecoRange: 'A45–D02',
    pgn: [
      '1. d4 {Stake a central claim with a solid, flexible structure.}',
      'd5',
      '(1... Nf6 2. Bf4 g6 {King-side fianchetto setup: keep the dark-squared bishop safe.}',
      '3. e3 Bg7 4. Nf3 O-O 5. Be2 d6',
      '6. h3 {Create a retreat square on h2 before Black plays ...Nh5.})',
      '2. Bf4 {London System: develop the dark-squared bishop outside the pawn chain.}',
      'Nf6 3. e3 c5 {Black challenges d4; reinforce with the c3-d4-e3 pyramid.}',
      '(3... e6 4. Nf3 Bd6 5. Bg3 {Inviting ...Bxg3 hxg3, opening the h-file for White.})',
      '4. c3 {Protect d4 solidly and open the Qa4/Qb3 diagonal.}',
      'Nc6 5. Nd2 {Complete harmonious development before committing the g1-knight.}',
    ].join(' '),
  },
  {
    id: 'caro-kann',
    name: 'Caro-Kann Defense (vs 1. e4)',
    color: 'black',
    tagline: 'Classical, resilient pawn structure meeting the Main Line, Advance, and Exchange.',
    ecoRange: 'B10–B19',
    pgn: [
      '1. e4 c6 {Caro-Kann Defense: prepare ...d5 with a rock-solid pawn structure.}',
      '2. d4 d5 3. Nc3',
      '(3. e5 Bf5 {Advance Variation: develop the light-squared bishop outside the pawn chain.}',
      '4. Nf3 e6 5. Be2 c5 {Strike immediately at the base of White\'s d4-e5 chain.})',
      '(3. exd5 cxd5 4. Bd3 Nc6 5. c3 Nf6 {Exchange Variation: solid structure with active queenside play.})',
      'dxe4 4. Nxe4 Bf5 {Classical Main Line: challenge the centralized knight right away.}',
      '5. Ng3 Bg6 {Keep the bishop active on the h7-b1 diagonal before playing ...e6.}',
    ].join(' '),
  },
  {
    id: 'queens-gambit-declined',
    name: "Queen's Gambit Declined (vs 1. d4)",
    color: 'black',
    tagline: 'Timeless classical defense to 1. d4 with ...e6, ...Nf6, and ...Be7.',
    ecoRange: 'D30–D69',
    pgn: [
      '1. d4 d5 {Occupy the center and prevent White from taking e4 uncontested.}',
      '2. c4 e6 {Queen\'s Gambit Declined: maintain a firm stronghold on d5.}',
      '3. Nc3',
      '(3. Nf3 Nf6 4. Bg5 Be7 5. e3 O-O {Unpin the knight early and castle to safety before ...c5 or ...Nbd7.})',
      'Nf6 4. Bg5 Be7 {Break the pin immediately and prepare kingside castling.}',
      '5. e3 O-O 6. Nf3 h6 {Put the question to the g5 bishop before completing queenside development.}',
    ].join(' '),
  },
];

/**
 * Instantiate a fresh Repertoire from a curated starter template id.
 * Returns null if no template matches `templateId`.
 */
export function instantiateStarterRepertoire(templateId: string): Repertoire | null {
  const tpl = STARTER_TEMPLATES.find((t) => t.id === templateId);
  if (!tpl) return null;
  const rep = createRepertoire(tpl.name, tpl.color);
  return importPgnIntoRepertoire(rep, tpl.pgn).repertoire;
}
