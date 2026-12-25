import { NextRequest, NextResponse } from 'next/server';
import {
  buildRateLimitHeaders,
  extractClientKey,
  roadsRateLimiter,
  upstreamRoadsRateLimiter,
} from '@/infrastructure/network/rateLimiter';
import {
  RoadProviderError,
  canServeFromServerCache,
  resolveRoadNetworkForBounds,
} from '@/infrastructure/network/overpassService';

function structuredError(
  status: number,
  code: string,
  message: string,
  extraHeaders: Record<string, string> = {},
  retryAfter?: number,
  retryable: boolean = false,
  source: string = 'api/roads'
) {
  const headers: Record<string, string> = { ...extraHeaders };
  if (typeof retryAfter === 'number' && retryAfter > 0 && !headers['Retry-After']) {
    headers['Retry-After'] = String(retryAfter);
  }
  return NextResponse.json(
    {
      success: false,
      code,
      message,
      error: message,
      ...(typeof retryAfter === 'number' ? { retryAfter } : {}),
      retryable,
      source,
    },
    { status, headers }
  );
}

export async function GET(request: NextRequest) {
  const clientKey = extractClientKey(request);
  const { searchParams } = new URL(request.url);

  const south = parseFloat(searchParams.get('south') || '');
  const west = parseFloat(searchParams.get('west') || '');
  const north = parseFloat(searchParams.get('north') || '');
  const east = parseFloat(searchParams.get('east') || '');

  const invalidNumbers =
    !Number.isFinite(south) ||
    !Number.isFinite(west) ||
    !Number.isFinite(north) ||
    !Number.isFinite(east);

  if (invalidNumbers) {
    const decision = roadsRateLimiter.checkAndConsume(clientKey);
    const headers = buildRateLimitHeaders(decision);
    if (!decision.allowed) {
      return structuredError(
        429,
        'LOCAL_RATE_LIMITED',
        `Road API rate limit exceeded. Try again in ${decision.retryAfterSeconds}s.`,
        headers,
        decision.retryAfterSeconds,
        true
      );
    }
    return structuredError(
      400,
      'INVALID_BOUNDS',
      'Missing or invalid bounding box coordinates (south, west, north, east).',
      headers
    );
  }

  if (
    south < -90 ||
    north > 90 ||
    west < -180 ||
    east > 180 ||
    north <= south ||
    east <= west
  ) {
    const decision = roadsRateLimiter.checkAndConsume(clientKey);
    const headers = buildRateLimitHeaders(decision);
    if (!decision.allowed) {
      return structuredError(
        429,
        'LOCAL_RATE_LIMITED',
        `Road API rate limit exceeded. Try again in ${decision.retryAfterSeconds}s.`,
        headers,
        decision.retryAfterSeconds,
        true
      );
    }
    return structuredError(
      400,
      'INVALID_BOUNDS',
      'Bounding box coordinates must satisfy -90 <= south < north <= 90 and -180 <= west < east <= 180.',
      headers
    );
  }

  const latSpan = north - south;
  const lngSpan = east - west;

  if (latSpan <= 0.0001 || lngSpan <= 0.0001) {
    return structuredError(
      400,
      'INVALID_BOUNDS',
      'Bounding box is extremely tiny (<10m). Please draw a slightly larger box.'
    );
  }

  if (latSpan > 0.30 || lngSpan > 0.40) {
    return structuredError(
      400,
      'AREA_TOO_LARGE',
      'Selected region exceeds max metro fetch span (~33 km × 40 km). Please narrow slightly.'
    );
  }

  const bounds = { south, west, north, east };

  // Serve valid server-cache hits WITHOUT burning the expensive upstream rate-limit budget
  let rlHeaders: Record<string, string> = {};
  if (!canServeFromServerCache(bounds)) {
    const upstreamDecision = upstreamRoadsRateLimiter.checkAndConsume(clientKey);
    const clientDecision = roadsRateLimiter.checkAndConsume(clientKey);
    rlHeaders = buildRateLimitHeaders(
      upstreamDecision.allowed ? clientDecision : upstreamDecision
    );
    if (!upstreamDecision.allowed) {
      return structuredError(
        429,
        'LOCAL_RATE_LIMITED',
        `Too many uncached road fetches right now. Retry in ${upstreamDecision.retryAfterSeconds}s or use a cached/bundled city.`,
        rlHeaders,
        upstreamDecision.retryAfterSeconds,
        true
      );
    }
    if (!clientDecision.allowed) {
      return structuredError(
        429,
        'LOCAL_RATE_LIMITED',
        `Road API rate limit exceeded. Try again in ${clientDecision.retryAfterSeconds}s.`,
        rlHeaders,
        clientDecision.retryAfterSeconds,
        true
      );
    }
  } else {
    rlHeaders = { 'X-Cache': 'HIT' };
  }

  try {
    const res = await resolveRoadNetworkForBounds(bounds);
    const limitations: string[] = [];
    if (res.payload.turnRestrictionsOmitted) {
      limitations.push('Turn restrictions omitted for wide bounding box fetch.');
    }
    if (res.payload.waysTruncated) {
      limitations.push('Road extract reached the 40,000-way cap; outer streets may be incomplete.');
    }
    if (res.stale) {
      limitations.push('Served stale cached extract while Overpass mirrors recover.');
    }

    return NextResponse.json(
      {
        success: true,
        cached: res.cached,
        stale: res.stale,
        coveringCacheHit: res.coveringCacheHit,
        count: res.payload.roads.length,
        roads: res.payload.roads,
        turnRestrictions: res.payload.turnRestrictions,
        waysTruncated: res.payload.waysTruncated,
        turnRestrictionsOmitted: res.payload.turnRestrictionsOmitted,
        limitations,
        requestId: res.requestId,
        diagnostics: res.diagnostics,
      },
      { headers: rlHeaders }
    );
  } catch (err: unknown) {
    if (err instanceof RoadProviderError) {
      return structuredError(
        err.status,
        err.code,
        err.message,
        rlHeaders,
        err.retryAfter,
        err.retryable,
        err.source
      );
    }
    return structuredError(
      502,
      'NETWORK_UNAVAILABLE',
      'Failed to download road network from Overpass API mirrors.',
      rlHeaders,
      undefined,
      true,
      'overpass'
    );
  }
}
