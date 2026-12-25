import { NextRequest, NextResponse } from 'next/server';
import {
  buildRateLimitHeaders,
  extractClientKey,
  geocodeRateLimiter,
} from '@/infrastructure/network/rateLimiter';

export interface GeocodeResultItem {
  place_id: number | string;
  display_name: string;
  lat: number;
  lon: number;
  boundingbox?: string[];
  type?: string;
}

interface CacheEntry {
  data: GeocodeResultItem[];
  timestamp: number;
}

const CACHE_TTL_MS = 60 * 60 * 1000;
const MAX_CACHE_ENTRIES = 200;
const MAX_QUERY_LENGTH = 160;
const UPSTREAM_TIMEOUT_MS = 10_000;
const MIN_NOMINATIM_INTERVAL_MS = 1_050;

const cache = new Map<string, CacheEntry>();
const inFlight = new Map<string, Promise<GeocodeResultItem[]>>();

// Serialized throttle chain so concurrent requests never burst Nominatim past 1 req/sec
let throttleChain: Promise<void> = Promise.resolve();
let lastUpstreamRequestMs = 0;

function scheduleNominatimSlot(): Promise<void> {
  const slot = throttleChain.then(async () => {
    const now = Date.now();
    const waitMs = Math.max(0, MIN_NOMINATIM_INTERVAL_MS - (now - lastUpstreamRequestMs));
    if (waitMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
    lastUpstreamRequestMs = Date.now();
  });
  throttleChain = slot.catch(() => {
    // Keep chain alive even if an earlier slot rejected
  });
  return slot;
}

function setBoundedCache(key: string, data: GeocodeResultItem[]): void {
  if (cache.has(key)) {
    cache.delete(key);
  } else if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) cache.delete(oldestKey);
  }
  cache.set(key, { data, timestamp: Date.now() });
}

function getCached(key: string): GeocodeResultItem[] | null {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.timestamp >= CACHE_TTL_MS) {
    cache.delete(key);
    return null;
  }
  // Refresh LRU recency
  cache.delete(key);
  cache.set(key, entry);
  return entry.data;
}

interface NominatimRawItem {
  place_id: number | string;
  display_name: string;
  lat: string;
  lon: string;
  boundingbox?: string[];
  type?: string;
}

async function fetchNominatimWithRetry(
  query: string,
  signal: AbortSignal
): Promise<GeocodeResultItem[]> {
  const url = new URL('https://nominatim.openstreetmap.org/search');
  url.searchParams.set('format', 'json');
  url.searchParams.set('q', query);
  url.searchParams.set('limit', '6');
  url.searchParams.set('addressdetails', '1');

  const baseAgent =
    process.env.NOMINATIM_USER_AGENT ||
    'PathfinderSimulator/2.0 (Next.js; OpenStreetMap routing tool)';
  const contact = process.env.NOMINATIM_CONTACT_EMAIL?.trim();
  const userAgent = contact ? `${baseAgent} (${contact})` : baseAgent;

  const maxAttempts = 2;
  let lastStatus = 502;
  let lastErrorText = 'Nominatim request failed';

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    await scheduleNominatimSlot();
    if (signal.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
    const onParentAbort = () => controller.abort();
    signal.addEventListener('abort', onParentAbort, { once: true });

    try {
      const res = await fetch(url.toString(), {
        headers: {
          'User-Agent': userAgent,
          'Accept-Language': 'en',
          Accept: 'application/json',
        },
        signal: controller.signal,
      });

      if (res.ok) {
        const rawData: unknown = await res.json();
        return Array.isArray(rawData)
          ? (rawData as NominatimRawItem[])
              .map((item) => ({
                place_id: item.place_id,
                display_name: item.display_name,
                lat: parseFloat(item.lat),
                lon: parseFloat(item.lon),
                boundingbox: item.boundingbox,
                type: item.type,
              }))
              .filter((item) => Number.isFinite(item.lat) && Number.isFinite(item.lon))
          : [];
      }

      lastStatus = res.status;
      lastErrorText = `Nominatim API returned HTTP ${res.status}`;
      if (res.status !== 429 && res.status < 500) {
        break;
      }
    } finally {
      clearTimeout(timeoutId);
      signal.removeEventListener('abort', onParentAbort);
    }

    // Jittered backoff before retry
    const jitter = 200 + Math.floor(Math.random() * 250);
    await new Promise((resolve) => setTimeout(resolve, 600 * (attempt + 1) + jitter));
  }

  const err = new Error(lastErrorText) as Error & { status?: number };
  err.status = lastStatus;
  throw err;
}

export async function GET(request: NextRequest) {
  const rateDecision = geocodeRateLimiter.checkAndConsume(extractClientKey(request));
  const rlHeaders = buildRateLimitHeaders(rateDecision);
  if (!rateDecision.allowed) {
    return NextResponse.json(
      {
        error: `Rate limit exceeded. Try again in ${rateDecision.retryAfterSeconds}s.`,
      },
      { status: 429, headers: rlHeaders }
    );
  }

  const rawQuery = request.nextUrl.searchParams.get('q') ?? '';
  const query = rawQuery.replace(/[\u0000-\u001F\u007F]/g, '').trim();

  if (!query) {
    return NextResponse.json(
      { error: 'Query parameter "q" is required.' },
      { status: 400, headers: rlHeaders }
    );
  }

  if (query.length > MAX_QUERY_LENGTH) {
    return NextResponse.json(
      { error: `Query exceeds maximum length of ${MAX_QUERY_LENGTH} characters.` },
      { status: 400, headers: rlHeaders }
    );
  }

  const cacheKey = query.toLowerCase();
  const cached = getCached(cacheKey);
  if (cached) {
    return NextResponse.json(cached, { headers: rlHeaders });
  }

  let pending = inFlight.get(cacheKey);
  if (!pending) {
    pending = fetchNominatimWithRetry(query, request.signal).then((formatted) => {
      setBoundedCache(cacheKey, formatted);
      return formatted;
    });
    inFlight.set(cacheKey, pending);
    pending.finally(() => {
      inFlight.delete(cacheKey);
    });
  }

  try {
    const formatted = await pending;
    return NextResponse.json(formatted, { headers: rlHeaders });
  } catch (error: unknown) {
    const isAbort =
      error instanceof Error && error.name === 'AbortError';
    const status =
      typeof (error as { status?: number })?.status === 'number'
        ? (error as { status: number }).status
        : isAbort
        ? 504
        : 502;
    const message = isAbort
      ? 'Geocoding request timed out. Please try again.'
      : 'Geocoding service temporarily unavailable.';
    return NextResponse.json({ error: message }, { status, headers: rlHeaders });
  }
}
