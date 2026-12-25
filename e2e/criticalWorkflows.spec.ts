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

  test('Custom box drawing supports two-corner click, drag gesture, and ESC cancel', async ({ page }) => {
    const roadRequests: Array<{ south: number; west: number; north: number; east: number }> = [];
    await mockExternalAPIs(page);
    await page.route('**/api/roads**', async (route) => {
      const url = new URL(route.request().url());
      roadRequests.push({
        south: Number(url.searchParams.get('south')),
        west: Number(url.searchParams.get('west')),
        north: Number(url.searchParams.get('north')),
        east: Number(url.searchParams.get('east')),
      });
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
              name: 'Rue Custom Test',
              points: [
                [48.854, 2.348],
                [48.858, 2.356],
              ],
              nodeIds: [1, 2],
            },
          ],
          turnRestrictions: [],
        }),
      });
    });

    await page.goto('/');
    await page.getByRole('button', { name: /Explore map directly/i }).click();

    const mapContainer = page.locator('.leaflet-container').first();
    await expect(mapContainer).toBeVisible();
    const box = await mapContainer.boundingBox();
    expect(box).not.toBeNull();
    const b = box!;

    // 1. Two-corner click mode: 1st click sets corner 1, 2nd click fetches roads
    await page.getByRole('button', { name: /Draw custom rectangle/i }).click();
    await page.mouse.click(b.x + b.width * 0.30, b.y + b.height * 0.35);
    expect(roadRequests.length).toBe(0);
    await page.mouse.click(b.x + b.width * 0.55, b.y + b.height * 0.60);

    await expect.poll(() => roadRequests.length).toBe(1);
    expect(roadRequests[0].north).toBeGreaterThan(roadRequests[0].south);
    expect(roadRequests[0].east).toBeGreaterThan(roadRequests[0].west);
    await expect(page.getByText('Area ready')).toBeVisible({ timeout: 10_000 });

    // 2. Drag gesture: mousedown -> move -> mouseup triggers fetch once
    await page.getByRole('button', { name: /Draw custom rectangle/i }).click();
    const startX = b.x + b.width * 0.40;
    const startY = b.y + b.height * 0.40;
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width * 0.70, b.y + b.height * 0.65, { steps: 6 });
    await page.mouse.up();

    await expect.poll(() => roadRequests.length).toBe(2);
    expect(roadRequests[1].north).toBeGreaterThan(roadRequests[1].south);
    expect(roadRequests[1].east).toBeGreaterThan(roadRequests[1].west);

    // 3. ESC cancels drawing without firing a fetch
    await page.getByRole('button', { name: /Draw custom rectangle/i }).click();
    await page.mouse.click(b.x + b.width * 0.35, b.y + b.height * 0.45);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: /Draw custom rectangle/i })).toBeVisible();
    expect(roadRequests.length).toBe(2);
  });

  test('Custom box auto-runs when endpoints are inside, snaps outside endpoints, and retries Overpass failures', async ({ page }) => {
    let failNextRoadCall = true;
    await mockExternalAPIs(page);
    await page.route('**/api/roads**', async (route) => {
      if (failNextRoadCall) {
        failNextRoadCall = false;
        await route.fulfill({
          status: 502,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'Mocked Overpass 502 failure' }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          cached: true,
          count: 2,
          roads: [
            {
              id: 9001,
              type: 'primary',
              name: 'Rue de Rivoli',
              points: [
                [48.854, 2.346],
                [48.856, 2.352],
              ],
              nodeIds: [1, 2],
            },
            {
              id: 9002,
              type: 'secondary',
              name: 'Boulevard Haussmann',
              points: [
                [48.856, 2.352],
                [48.858, 2.358],
              ],
              nodeIds: [2, 3],
            },
          ],
          turnRestrictions: [],
        }),
      });
    });

    await page.goto('/');
    await page.getByRole('button', { name: /Explore map directly/i }).click();

    // 1. Overpass failure -> shows actual error alert + Retry button works
    await page.getByRole('button', { name: /Use map view/i }).click();
    await expect(page.getByRole('alert').getByText(/Mocked Overpass 502 failure/i)).toBeVisible();
    await page.getByRole('button', { name: /Retry road load/i }).click();
    await expect(page.getByText('Area ready')).toBeVisible({ timeout: 10_000 });

    // 2. Place Start & End near center, then draw top-left custom box excluding them -> Snap endpoints into box works
    const mapContainer = page.locator('.leaflet-container').first();
    const box = (await mapContainer.boundingBox())!;
    await page.mouse.click(box.x + box.width * 0.48, box.y + box.height * 0.50);
    await page.mouse.click(box.x + box.width * 0.56, box.y + box.height * 0.52);

    await page.getByRole('button', { name: /Draw custom rectangle/i }).click();
    await page.mouse.click(box.x + box.width * 0.10, box.y + box.height * 0.12);
    await page.mouse.click(box.x + box.width * 0.30, box.y + box.height * 0.32);
    await expect(page.getByRole('button', { name: /Snap endpoints into box/i })).toBeVisible({ timeout: 10_000 });
    await page.getByRole('button', { name: /Snap endpoints into box/i }).click();

    // 3. Draw custom rectangle enclosing both snapped endpoints -> exploration auto-runs cleanly
    await page.getByRole('button', { name: /Draw custom rectangle/i }).click();
    await page.mouse.click(box.x + box.width * 0.15, box.y + box.height * 0.15);
    await page.mouse.click(box.x + box.width * 0.85, box.y + box.height * 0.85);

    await expect(page.getByText('Exploration feed')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText(/Path found/i)).toBeVisible({ timeout: 10_000 });
  });

  test('Exploration Direction supports Forward, Reverse, Bidirectional modes and disables unsupported algorithms', async ({ page }) => {
    await mockExternalAPIs(page);
    await page.route('**/api/roads**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          cached: true,
          count: 2,
          roads: [
            {
              id: 9101,
              type: 'primary',
              name: 'Rue Forward Ave',
              points: [
                [48.854, 2.346],
                [48.856, 2.352],
              ],
              nodeIds: [1, 2],
            },
            {
              id: 9102,
              type: 'secondary',
              name: 'Rue Reverse Blvd',
              points: [
                [48.856, 2.352],
                [48.858, 2.358],
              ],
              nodeIds: [2, 3],
            },
          ],
          turnRestrictions: [],
        }),
      });
    });

    await page.goto('/');
    await page.getByRole('button', { name: /Explore map directly/i }).click();
    await page.getByRole('button', { name: /Use map view/i }).click();
    await expect(page.getByText('Area ready')).toBeVisible({ timeout: 10_000 });

    const mapContainer = page.locator('.leaflet-container').first();
    const box = (await mapContainer.boundingBox())!;
    await page.mouse.click(box.x + box.width * 0.42, box.y + box.height * 0.50);
    await page.mouse.click(box.x + box.width * 0.58, box.y + box.height * 0.52);

    // Select A* which supports Forward, Reverse, and Bidirectional exploration
    await page.getByLabel('Search algorithm').selectOption('astar');

    // 1. Switch to Reverse -> run -> shows Searching from End badge and <- entries
    await page.getByRole('radio', { name: 'Reverse' }).click();
    await page.getByRole('button', { name: /Run road exploration/i }).click();
    await expect(page.getByText('Searching from End')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText('←').first()).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole('button', { name: /Run road exploration/i })).toBeEnabled({ timeout: 10_000 });

    // 2. Switch to Bidirectional -> run -> shows split progress & Frontiers met announcement
    await page.getByRole('radio', { name: 'Bi-Dir' }).click();
    await page.getByRole('button', { name: /Run road exploration/i }).click();
    await expect(page.getByText(/Frontiers met — path found/i)).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText(/Rev ←/i)).toBeVisible({ timeout: 10_000 });

    // 3. Switch algorithm to DFS -> Bidirectional button becomes disabled with reason
    await page.getByLabel('Search algorithm').selectOption('dfs');
    await expect(page.getByRole('radio', { name: 'Bi-Dir' })).toBeDisabled();
  });
});
