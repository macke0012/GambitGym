import { expect, test } from '@playwright/test';

test.describe('GambitGym production bundle E2E', () => {
  test('renders landing page, navigates sections, and serves valid PWA manifest', async ({ page, request }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });

    await page.goto('/');
    await expect(page.getByRole('button', { name: /GambitGym/i })).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Master openings');

    const manifestRes = await request.get('/manifest.webmanifest');
    expect(manifestRes.status()).toBe(200);
    const manifest = (await manifestRes.json()) as { short_name?: string };
    expect(manifest.short_name).toBe('GambitGym');

    for (const tab of ['Openings', 'Repertoire', 'Review', 'Engine', 'My Games', 'About']) {
      await page.getByRole('navigation', { name: 'Main sections' }).getByRole('button', { name: new RegExp(`^${tab}`) }).click();
    }

    const storyTrigger = page.getByRole('button', { name: /Vibecoded story/i });
    await expect(storyTrigger).toHaveAttribute('aria-expanded', 'false');
    await storyTrigger.click();
    await expect(storyTrigger).toHaveAttribute('aria-expanded', 'true');

    await expect(page.getByRole('link', { name: /GitHub/i })).toHaveAttribute(
      'href',
      'https://github.com/macke0012/GambitGym',
    );
    expect(errors).toEqual([]);
  });

  test('searches an opening and starts a line drill', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });

    await page.goto('/');
    await page.getByRole('navigation', { name: 'Main sections' }).getByRole('button', { name: 'Openings' }).click();

    const search = page.getByPlaceholder(/search/i);
    await search.fill('Italian Game');
    await page.getByRole('button', { name: /Italian Game/i }).first().click();

    await expect(page.getByRole('button', { name: 'Start training' })).toBeVisible();
    await page.getByRole('button', { name: 'Start training' }).click();

    await expect(page.getByRole('button', { name: /Hint/i })).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('adds a starter pack, inspects move tree, and grades an FSRS review card', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });

    await page.goto('/');
    await page.getByRole('navigation', { name: 'Main sections' }).getByRole('button', { name: 'Repertoire' }).click();

    await page.getByRole('button', { name: 'Starter packs' }).click();
    await page
      .locator('.rep-modal')
      .getByRole('button', { name: 'Add repertoire' })
      .first()
      .click();

    await page.getByRole('tab', { name: 'Tree' }).click();
    await expect(page.locator('.rep-tree')).toContainText('e4');

    await page.getByRole('navigation', { name: 'Main sections' }).getByRole('button', { name: /^Review/ }).click();
    await expect(page.getByText('Spaced Repetition Review')).toBeVisible();
    await expect(page.getByText('Play your move as White.')).toBeVisible();

    // Play 4. c3 in Giuoco Piano (first sorted card) by clicking c2 then c3
    await expect(page.getByText('1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5')).toBeVisible();
    await page.locator('[data-square="c2"]').click();
    await page.locator('[data-square="c3"]').click();

    // FSRS grade buttons appear
    const goodBtn = page.getByRole('button', { name: /Good/i });
    await expect(goodBtn).toBeVisible();
    await goodBtn.click();

    // Due count drops from 20 to 19
    await expect(page.locator('.rv-stat-value').first()).toHaveText('19');
    expect(errors).toEqual([]);
  });

  test('loads Stockfish WASM worker and produces an evaluation', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });

    await page.goto('/');
    await page.getByRole('navigation', { name: 'Main sections' }).getByRole('button', { name: 'Engine' }).click();

    await expect(page.getByRole('tab', { name: 'Play vs Stockfish' })).toBeVisible();
    // Wait for Stockfish worker to finish evaluating the starting position (replaces placeholder "—")
    await expect(page.getByRole('meter')).not.toHaveText('—', { timeout: 15_000 });
    expect(errors).toEqual([]);
  });

  test('has zero horizontal overflow on 375x812 mobile across key views', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });

    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/');

    for (const tab of ['Home', 'Openings', 'Repertoire', 'Review', 'Engine', 'My Games', 'About']) {
      await page.getByRole('navigation', { name: 'Main sections' }).getByRole('button', { name: new RegExp(`^${tab}`) }).click();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
      expect(overflow, `Horizontal overflow on tab ${tab}`).toBe(false);
    }

    expect(errors).toEqual([]);
  });

  test('reviews a pasted PGN game in My Games with move tiers, accuracy, and explanations', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });

    await page.goto('/');
    await page.getByRole('navigation', { name: 'Main sections' }).getByRole('button', { name: 'My Games' }).click();

    await page.getByRole('button', { name: 'Paste PGN' }).click();
    await page.getByLabel('Game PGN').fill('1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7#');
    await page.getByRole('button', { name: 'Load PGN' }).click();

    await expect(page.getByRole('heading', { name: 'Game Review' })).toBeVisible();
    await page.getByRole('button', { name: 'Review game' }).click();

    await expect(page.getByText('White accuracy')).toBeVisible({ timeout: 25_000 });
    await expect(page.getByText('Black accuracy')).toBeVisible();
    await expect(page.getByRole('img', { name: /Game evaluation chart/i })).toBeVisible();

    // Jump to 3...Nf6?? blunder and check concrete mate explanation + destination square badge
    await page.locator('.rg-moves-card button', { hasText: 'Nf6' }).click();
    await expect(page.locator('.gr-why')).toContainText(/mate/i);
    await expect(page.locator('.rg-sq-badge.is-blunder')).toHaveText('??');

    // Toggle theme between Dark and Light cleanly without errors
    await page.getByRole('button', { name: /Switch to Light theme/i }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await page.getByRole('button', { name: /Switch to Dark theme/i }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

    // Visiting /#admin unauthenticated renders the admin access gate without exposing stats or errors
    await page.goto('/#admin');
    await expect(
      page.getByRole('heading', { name: /Admin Sign-In Required|Admin unavailable/i }),
    ).toBeVisible();

    expect(errors).toEqual([]);
  });
});
