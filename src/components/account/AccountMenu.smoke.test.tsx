import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import AccountMenu from './AccountMenu';

describe('AccountMenu smoke test', () => {
  it('renders Save / Sync trigger button', () => {
    const html = renderToString(<AccountMenu />);
    expect(html).toContain('Save / Sync');
    expect(html).toContain('acm-trigger');
  });
});
