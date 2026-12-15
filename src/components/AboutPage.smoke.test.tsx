import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import AboutPage from './AboutPage';

describe('AboutPage smoke test', () => {
  it('renders vibecoded, open source, GitHub PR/feature request, and chessreps.com inspiration copy', () => {
    const html = renderToString(<AboutPage onNavigate={() => {}} />);
    expect(html).toContain('vibecoded');
    expect(html).toContain('open source');
    expect(html).toContain('chessreps.com');
    expect(html).toContain('pull request');
    expect(html).toContain('GitHub');
    expect(html).toContain('Openings Browser');
    expect(html).toContain('Spaced Repetition (FSRS Review)');
    expect(html).toContain('Game Review');
    expect(html).toContain('Why it’s there');
    expect(html).toContain('What is collected');
    expect(html).toContain('What is not collected');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('Expand all');
  });
});
