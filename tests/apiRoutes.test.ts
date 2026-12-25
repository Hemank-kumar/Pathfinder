import { describe, it, expect, vi, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import { GET as geocodeGET } from '@/app/api/geocode/route';
import { GET as roadsGET } from '@/app/api/roads/route';

describe('API Routes Validation & Mocking', () => {
  afterEach(() => {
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
});
