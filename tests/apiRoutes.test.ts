import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { GET as geocodeGET } from '@/app/api/geocode/route';
import { GET as roadsGET } from '@/app/api/roads/route';
import { overpassLoadBalancer } from '@/infrastructure/network/loadBalancer';
import { resetOverpassServiceForTests } from '@/infrastructure/network/overpassService';
import {
  roadsRateLimiter,
  upstreamRoadsRateLimiter,
} from '@/infrastructure/network/rateLimiter';

describe('API Routes Validation & Mocking', () => {
  beforeEach(() => {
    overpassLoadBalancer.reset();
    roadsRateLimiter.reset();
    upstreamRoadsRateLimiter.reset();
    resetOverpassServiceForTests();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('/api/geocode rejects empty and oversized queries', async () => {
    const emptyReq = new NextRequest('http://localhost:3000/api/geocode?q=');
    const emptyRes = await geocodeGET(emptyReq);
    expect(emptyRes.status).toBe(400);

    const longQuery = 'a'.repeat(165);
    const longReq = new NextRequest(`http://localhost:3000/api/geocode?q=${longQuery}`);
    const longRes = await geocodeGET(longReq);
    expect(longRes.status).toBe(400);
  });

  it('/api/geocode returns formatted results and serves subsequent identical query from cache', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => [
        {
          place_id: 42,
          display_name: 'Paris, France',
          lat: '48.8566',
          lon: '2.3522',
          type: 'city',
        },
      ],
    }));
    vi.stubGlobal('fetch', fetchMock);

    const req1 = new NextRequest('http://localhost:3000/api/geocode?q=ParisTestCache1');
    const res1 = await geocodeGET(req1);
    expect(res1.status).toBe(200);
    const body1 = await res1.json();
    expect(body1[0].lat).toBeCloseTo(48.8566, 4);

    const req2 = new NextRequest('http://localhost:3000/api/geocode?q=paristestcache1');
    const res2 = await geocodeGET(req2);
    expect(res2.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('/api/roads validates bounding box coordinates, orientation, and span limits', async () => {
    const missing = await roadsGET(new NextRequest('http://localhost:3000/api/roads'));
    expect(missing.status).toBe(400);

    const inverted = await roadsGET(
      new NextRequest('http://localhost:3000/api/roads?south=48.86&west=2.34&north=48.85&east=2.35')
    );
    expect(inverted.status).toBe(400);

    const tooLarge = await roadsGET(
      new NextRequest('http://localhost:3000/api/roads?south=48.0&west=2.0&north=49.0&east=3.0')
    );
    expect(tooLarge.status).toBe(400);
  });

  it('/api/roads parses Overpass JSON response cleanly and caches by rounded bbox', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        elements: [
          { type: 'node', id: 10, lat: 48.851, lon: 2.341 },
          { type: 'node', id: 11, lat: 48.852, lon: 2.342 },
          {
            type: 'way',
            id: 100,
            nodes: [10, 11],
            tags: { highway: 'residential', oneway: 'yes', maxspeed: '30', name: 'Rue Test' },
          },
          {
            type: 'way',
            id: 101,
            nodes: [10, 11],
            tags: { highway: 'construction' },
          },
        ],
      }),
    }));
    vi.stubGlobal('fetch', fetchMock);

    const url = 'http://localhost:3000/api/roads?south=48.8500&west=2.3400&north=48.8550&east=2.3450';
    const res1 = await roadsGET(new NextRequest(url));
    expect(res1.status).toBe(200);
    const data1 = await res1.json();
    expect(data1.success).toBe(true);
    expect(data1.count).toBe(1);
    expect(data1.roads[0].name).toBe('Rue Test');
    expect(data1.roads[0].maxspeed).toBe(30);

    const res2 = await roadsGET(new NextRequest(url));
    const data2 = await res2.json();
    expect(data2.cached).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('/api/roads deduplicates concurrent identical requests & reuses covering cached regions without burning rate limit', async () => {
    let calls = 0;
    const fetchMock = vi.fn(async () => {
      calls++;
      await new Promise((r) => setTimeout(r, 20));
      return {
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          elements: [
            { type: 'node', id: 1, lat: 48.855, lon: 2.345 },
            { type: 'node', id: 2, lat: 48.856, lon: 2.346 },
            { type: 'way', id: 501, nodes: [1, 2], tags: { highway: 'primary', name: 'Rue Rivoli' } },
          ],
        }),
      };
    });
    vi.stubGlobal('fetch', fetchMock);

    const wideUrl = 'http://localhost:3000/api/roads?south=48.840&west=2.329&north=48.871&east=2.374';
    const [rA, rB] = await Promise.all([
      roadsGET(new NextRequest(wideUrl, { headers: { 'x-forwarded-for': '198.51.100.2' } })),
      roadsGET(new NextRequest(wideUrl, { headers: { 'x-forwarded-for': '198.51.100.2' } })),
    ]);

    expect(rA.status).toBe(200);
    expect(rB.status).toBe(200);
    expect(calls).toBe(1);

    // Smaller sub-box covered by the cached wide region hits cache without calling Overpass or burning upstream quota
    const subUrl = 'http://localhost:3000/api/roads?south=48.850&west=2.340&north=48.860&east=2.355';
    const subRes = await roadsGET(
      new NextRequest(subUrl, { headers: { 'x-forwarded-for': '198.51.100.2' } })
    );
    const subBody = await subRes.json();
    expect(subRes.status).toBe(200);
    expect(subBody.cached).toBe(true);
    expect(subBody.coveringCacheHit).toBe(true);
    expect(calls).toBe(1);
  });

  it('/api/roads handles HTTP 429 Retry-After, malformed JSON, Overpass timeout remarks, and excludes open circuits cleanly', async () => {
    // 1. Upstream HTTP 429 with Retry-After trips mirror immediately and returns structured error
    const rlFetch = vi.fn(async () => ({
      ok: false,
      status: 429,
      headers: new Headers({ 'Retry-After': '45' }),
    }));
    vi.stubGlobal('fetch', rlFetch);

    const parisUrl =
      'http://localhost:3000/api/roads?south=48.841761&west=2.329646&north=48.871438&east=2.374753';
    const rlRes = await roadsGET(new NextRequest(parisUrl));
    expect(rlRes.status).toBe(429);
    const rlBody = await rlRes.json();
    expect(rlBody.success).toBe(false);
    expect(rlBody.code).toBe('UPSTREAM_RATE_LIMITED');
    expect(rlBody.retryAfter).toBe(45);
    expect(rlBody.retryable).toBe(true);
    expect(rlRes.headers.get('Retry-After')).toBe('45');

    // Open circuits are excluded on subsequent calls (circuit recovery verified in loadBalancer)
    const snapBefore = overpassLoadBalancer.getDiagnosticsSnapshot();
    const openedMirrors = snapBefore.filter((e) => e.circuitState === 'open');
    expect(openedMirrors.length).toBeGreaterThanOrEqual(1);
    const nextCandidates = overpassLoadBalancer.selectCandidateOrder();
    for (const op of openedMirrors) {
      expect(nextCandidates).not.toContain(op.url);
    }

    // 2. Overpass 200 payload with runtime timeout remark triggers fallback/structured error
    overpassLoadBalancer.reset();
    resetOverpassServiceForTests();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          remark: 'runtime error: Query timed out in "query" at line 1 after 14 seconds.',
          elements: [],
        }),
      }))
    );

    const remarkRes = await roadsGET(
      new NextRequest('http://localhost:3000/api/roads?south=48.851&west=2.341&north=48.856&east=2.349')
    );
    expect(remarkRes.status).toBe(504);
    const remarkBody = await remarkRes.json();
    expect(remarkBody.code).toBe('UPSTREAM_TIMEOUT');
    expect(remarkBody.message).toContain('timed out');

    // 3. Malformed JSON from all attempted mirrors returns INCOMPLETE_NETWORK 502
    overpassLoadBalancer.reset();
    resetOverpassServiceForTests();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => {
          throw new SyntaxError('Unexpected token < in JSON');
        },
      }))
    );

    const badJsonRes = await roadsGET(
      new NextRequest('http://localhost:3000/api/roads?south=48.851&west=2.341&north=48.856&east=2.349')
    );
    expect(badJsonRes.status).toBe(502);
    const badJsonBody = await badJsonRes.json();
    expect(badJsonBody.code).toBe('INCOMPLETE_NETWORK');
  });

  it('/api/roads serves stale cache fallback when upstream mirrors are unavailable or AbortError occurs', async () => {
    let now = 1_700_000_000_000;
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => now);

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          elements: [
            { type: 'node', id: 1, lat: 48.855, lon: 2.345 },
            { type: 'node', id: 2, lat: 48.856, lon: 2.346 },
            { type: 'way', id: 700, nodes: [1, 2], tags: { highway: 'secondary', name: 'Bd St Germain' } },
          ],
        }),
      }))
    );

    const url = 'http://localhost:3000/api/roads?south=48.852&west=2.342&north=48.859&east=2.349';
    const first = await roadsGET(new NextRequest(url));
    expect(first.status).toBe(200);

    // Advance Date.now past 1h fresh TTL, within 24h stale window
    now += 2 * 60 * 60 * 1000;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        const err = new Error('The operation was aborted') as Error & { name: string };
        err.name = 'AbortError';
        throw err;
      })
    );

    const fallback = await roadsGET(new NextRequest(url));
    nowSpy.mockRestore();
    expect(fallback.status).toBe(200);
    const fbBody = await fallback.json();
    expect(fbBody.cached).toBe(true);
    expect(fbBody.stale).toBe(true);
    expect(fbBody.roads[0].name).toBe('Bd St Germain');
  });
});
