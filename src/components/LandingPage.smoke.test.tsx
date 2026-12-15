import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import LandingPage from './LandingPage';

describe('LandingPage smoke test', () => {
  it('renders hero, how-it-works steps, and navigation CTAs', () => {
    const html = renderToString(<LandingPage openingCount={3865} onNavigate={() => {}} />);
    expect(html).toContain('3,865');
    expect(html).toContain('How it works');
    expect(html).toContain('Browse openings');
    expect(html).toContain('Repertoire builder');
    expect(html).toContain('Daily review (FSRS)');
    expect(html).toContain('Check my last games');
    expect(html).toContain('Chess.com');
  });
});
