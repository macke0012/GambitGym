import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { Chess } from 'chess.js';
import type { Color, Repertoire } from '../../types';
import { START_FEN } from '../../lib/chess-utils';
import type { RecentGame } from '../../lib/recent-games';
import { addMoveToRepertoire, createRepertoire } from '../../lib/repertoire';
import PrepReportPanel from './PrepReportPanel';

function buildRepertoire(name: string, color: Color, lines: string[][]): Repertoire {
  let rep = createRepertoire(name, color);
  for (const line of lines) {
    const chess = new Chess(START_FEN);
    for (const san of line) {
      const res = addMoveToRepertoire(rep, chess.fen(), san);
      if (!res) throw new Error(`Illegal move "${san}" in test repertoire`);
      rep = res.repertoire;
      chess.move(san);
    }
  }
  return rep;
}

function makeGame(
  id: string,
  moves: string[],
  opts: { userColor?: Color; result?: RecentGame['result'] } = {},
): RecentGame {
  return {
    id,
    platform: 'lichess',
    url: `https://lichess.org/${id}`,
    playedAt: 1_700_000_000_000,
    speed: 'rapid',
    rated: true,
    userColor: opts.userColor ?? 'white',
    opponentName: 'Opponent',
    result: opts.result ?? 'win',
    moves,
  };
}

const noop = () => {};

describe('PrepReportPanel smoke test', () => {
  it('renders summary chips, missing replies, batch add button, and user deviations', () => {
    const whiteRep = buildRepertoire('White e4', 'white', [['e4', 'e5', 'Nf3', 'Nc6']]);
    const games: RecentGame[] = [
      // On prep
      makeGame('g-book', ['e4', 'e5', 'Nf3', 'Nc6'], { result: 'win' }),
      // Opponent novelty: 1. e4 c5 (2x, 1L)
      makeGame('g-nov-1', ['e4', 'c5'], { result: 'loss' }),
      makeGame('g-nov-2', ['e4', 'c5'], { result: 'win' }),
      // Opponent novelty: 1. e4 c6 (1x, 0L)
      makeGame('g-nov-3', ['e4', 'c6'], { result: 'win' }),
      // User deviation: Played d4 instead of e4
      makeGame('g-dev-1', ['d4', 'd5'], { result: 'loss' }),
      // No repertoire (black game)
      makeGame('g-norep', ['e4', 'e5'], { userColor: 'black', result: 'win' }),
    ];

    const html = renderToString(
      <PrepReportPanel
        games={games}
        repertoires={[whiteRep]}
        onAddReply={noop}
        onAddManyReplies={noop}
        onSelectGame={noop}
      />,
    );

    expect(html).toContain('Prep report');
    expect(html).toContain('6 games');
    expect(html).toContain('On prep');
    expect(html).toContain('Opponent novelties');
    expect(html).toContain('Your deviations');
    expect(html).toContain('No repertoire');

    expect(html).toContain('1. e4 c5');
    expect(html).toContain('2× · 1L');
    expect(html).toContain('1. e4 c6');
    expect(html).toContain('White e4');
    expect(html).toContain('Add all top replies');
    expect(html).toContain('>Add<');

    expect(html).toContain('Played');
    expect(html).toContain('d4');
    expect(html).toContain('instead of');
    expect(html).toContain('e4');
    expect(html).toContain('>Inspect<');
  });

  it('caps missingReplies at 6 with Show all toggle and userDeviations at 5', () => {
    const whiteRep = buildRepertoire('1. e4 Main', 'white', [['e4', 'e5', 'Nf3']]);
    const replies = ['c5', 'c6', 'e6', 'd5', 'd6', 'Nf6', 'Nc6']; // 7 distinct novelties
    const userOpens = ['d4', 'c4', 'Nf3', 'g3', 'b3', 'f4']; // 6 distinct deviations

    const games: RecentGame[] = [
      ...replies.map((san, idx) => makeGame(`m-${idx}`, ['e4', san], { result: 'loss' })),
      ...userOpens.map((san, idx) => makeGame(`d-${idx}`, [san, 'd5'], { result: 'loss' })),
    ];

    const html = renderToString(
      <PrepReportPanel
        games={games}
        repertoires={[whiteRep]}
        onAddReply={noop}
        onAddManyReplies={noop}
        onSelectGame={noop}
      />,
    );

    expect(html).toContain('Show all (7)');
    // 7th novelty should not render before expanding
    expect(html).not.toContain('1. e4 Nc6');
    // 6th user deviation should be capped out (only top 5 rendered)
    expect(html).not.toContain('>f4<');
  });

  it('renders cleanly with empty games and single missing reply without Add all button', () => {
    const emptyHtml = renderToString(
      <PrepReportPanel
        games={[]}
        repertoires={[]}
        onAddReply={noop}
        onAddManyReplies={noop}
        onSelectGame={noop}
      />,
    );
    expect(emptyHtml).toContain('0 games');
    expect(emptyHtml).toContain('Load games to audit');

    const whiteRep = buildRepertoire('White', 'white', [['e4', 'e5']]);
    const singleHtml = renderToString(
      <PrepReportPanel
        games={[makeGame('single', ['e4', 'c5'])]}
        repertoires={[whiteRep]}
        onAddReply={noop}
        onAddManyReplies={noop}
        onSelectGame={noop}
      />,
    );
    expect(singleHtml).toContain('1. e4 c5');
    expect(singleHtml).not.toContain('Add all top replies');
  });
});
