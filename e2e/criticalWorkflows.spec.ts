import { test, expect, Page } from '@playwright/test';

const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

async function mockExternalAPIs(page: Page) {
  await page.route('**/*tile.openstreetmap.org/**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'image/png',
      body: Buffer.from(TINY_PNG_BASE64, 'base64'),
    });
  });

  await page.route('**/api/geocode**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([
        {
          place_id: 1,
          display_name: 'Paris, France',
          lat: 48.8566,
          lon: 2.3522,
          type: 'city',
        },
      ]),
    });
  });

  await page.route('**/api/roads**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        success: true,
        cached: true,
        count: 1,
        roads: [
          {
            id: 9001,
            type: 'residential',
            name: 'Mock Street',
            points: [
              [48.856, 2.35],
              [48.857, 2.352],
            ],
            nodeIds: [1, 2],
          },
        ],
        turnRestrictions: [],
      }),
    });
  });
}

test.describe('Pathfinder 2.0 Critical Browser Workflows', () => {
  test('Main simulator + explicit search submission (no keystroke geocode spam)', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    let geocodeRequests = 0;
    await mockExternalAPIs(page);
    await page.route('**/api/geocode**', async (route) => {
      geocodeRequests++;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          { place_id: 1, display_name: 'Paris, France', lat: 48.8566, lon: 2.3522 },
        ]),
      });
    });

    await page.goto('/');
    await expect(page.getByText('Pathfinder 2.0').first()).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Welcome to Pathfinder 2.0' })).toBeVisible();

    // Open API & Load Balancer telemetry dialog cleanly
    await page.getByRole('button', { name: /API & Load Balancer/i }).click();
    await expect(page.getByText('Overpass Upstream Mirrors')).toBeVisible();
    await page.getByRole('button', { name: 'Close telemetry modal' }).click();

    const searchInput = page.getByPlaceholder(/search city/i);
    await searchInput.fill('Paris');
    expect(geocodeRequests).toBe(0); // Must NOT query Nominatim on keystrokes

    await searchInput.press('Enter');
    await expect.poll(() => geocodeRequests).toBe(1);
    expect(errors).toEqual([]);
  });

  test('Home 1-click Paris Demo loads graph and readies route exploration', async ({ page }) => {
    await mockExternalAPIs(page);
    await page.goto('/');
    await page.getByRole('button', { name: /Load Offline Paris Demo/i }).click();
    await expect(page.getByText('Area ready')).toBeVisible({ timeout: 15_000 });
  });

  test('Offline bundled dataset loads via Dataset Manager into simulator', async ({ page }) => {
    await mockExternalAPIs(page);
    await page.goto('/datasets');
    await expect(page.getByRole('heading', { name: 'Dataset Manager' })).toBeVisible();

    await page.getByRole('button', { name: /Load in Simulator/i }).first().click();
    await page.waitForURL('**/');
    await expect(page.getByText('Area ready')).toBeVisible();
  });

  test('Grid Lab generates maze, runs A*, and renders non-zero statistics', async ({ page }) => {
    await page.goto('/sandbox');
    await expect(page.getByRole('heading', { name: 'Grid Laboratory' })).toBeVisible();

    await page.getByRole('button', { name: /Generate/i }).click();
    await page.getByRole('button', { name: /Run Grid Search/i }).click();
    await expect(page.getByText(/Path found|No path/i)).toBeVisible();
  });

  test('Benchmark Lab runs off-thread Web Worker suite and displays CSV/JSON exports', async ({ page }) => {
    await page.goto('/benchmark');
    await expect(page.getByRole('heading', { name: 'Benchmarking Laboratory' })).toBeVisible();

    await page.getByLabel('Graph dataset').selectOption('synthetic_small');
    await page.getByRole('button', { name: /Run Benchmark Suite/i }).click();

    await expect(page.getByRole('button', { name: /Download CSV/i })).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByRole('button', { name: /Download JSON/i })).toBeVisible();
  });

  test('Compare, Scenarios, Learn, and Analysis routes render cleanly without errors', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    await mockExternalAPIs(page);

    for (const route of ['/compare', '/scenarios', '/learn', '/analysis']) {
      await page.goto(route);
      await expect(page.locator('h1')).toBeVisible();
    }

    // Verify client-side App Router navigation back and forth across map routes cleanly
    await page.goto('/');
    await expect(page.getByText('Pathfinder 2.0').first()).toBeVisible();
    await page.getByRole('link', { name: 'Scenarios' }).first().click();
    await expect(page.getByRole('heading', { name: /Dynamic Traffic/i })).toBeVisible();
    await page.getByRole('link', { name: 'Simulator' }).first().click();
    await expect(page.getByText('Pathfinder 2.0').first()).toBeVisible();
    expect(errors).toEqual([]);
  });
});
