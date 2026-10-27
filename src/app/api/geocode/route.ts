import { NextRequest, NextResponse } from 'next/server';

interface CacheEntry {
  data: unknown;
  timestamp: number;
}

// In-memory cache with 1-hour TTL to be kind to Nominatim API
const cache = new Map<string, CacheEntry>();
const CACHE_TTL_MS = 60 * 60 * 1000;

// Rate limit helper: Nominatim requires max 1 req/sec
let lastRequestTime = 0;

export async function GET(request: NextRequest) {
  const searchParams = request.nextUrl.searchParams;
  const query = searchParams.get('q')?.trim();

  if (!query) {
    return NextResponse.json({ error: 'Query parameter "q" is required' }, { status: 400 });
  }

  const cacheKey = query.toLowerCase();
  const cached = cache.get(cacheKey);
  const now = Date.now();

  if (cached && now - cached.timestamp < CACHE_TTL_MS) {
    return NextResponse.json(cached.data);
  }

  // Throttle to respect 1 request per second
  const elapsed = now - lastRequestTime;
  if (elapsed < 1000) {
    await new Promise((resolve) => setTimeout(resolve, 1000 - elapsed));
  }
  lastRequestTime = Date.now();

  try {
    const url = new URL('https://nominatim.openstreetmap.org/search');
    url.searchParams.set('format', 'json');
    url.searchParams.set('q', query);
    url.searchParams.set('limit', '6');
    url.searchParams.set('addressdetails', '1');

    const res = await fetch(url.toString(), {
      headers: {
        'User-Agent':
          process.env.NOMINATIM_USER_AGENT ||
          'CityPathfinderSimulator/1.0 (Next.js; OpenStreetMap pathfinding tool)',
        'Accept-Language': 'en',
      },
      next: { revalidate: 3600 },
    });

    if (!res.ok) {
      return NextResponse.json(
        { error: `Nominatim API error: ${res.statusText}` },
        { status: res.status }
      );
    }

    interface NominatimItem {
      place_id: number | string;
      display_name: string;
      lat: string;
      lon: string;
      boundingbox?: string[];
      type?: string;
    }

    const rawData = await res.json();
    const formatted = Array.isArray(rawData)
      ? (rawData as NominatimItem[]).map((item) => ({
          place_id: item.place_id,
          display_name: item.display_name,
          lat: parseFloat(item.lat),
          lon: parseFloat(item.lon),
          boundingbox: item.boundingbox,
          type: item.type,
        }))
      : [];

    cache.set(cacheKey, { data: formatted, timestamp: Date.now() });

    return NextResponse.json(formatted);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to fetch geocoding data';
    return NextResponse.json(
      { error: message },
      { status: 500 }
    );
  }
}
