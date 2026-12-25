import { NextRequest, NextResponse } from 'next/server';
import { RawTurnRestriction, RoadWay, TurnRestrictionKind } from '@/domain/types';
import { overpassLoadBalancer } from '@/infrastructure/network/loadBalancer';
import {
  buildRateLimitHeaders,
  extractClientKey,
  roadsRateLimiter,
} from '@/infrastructure/network/rateLimiter';

interface CacheEntry {
  timestamp: number;
  roads: RoadWay[];
  turnRestrictions: RawTurnRestriction[];
}

const CACHE_TTL_MS = 60 * 60 * 1000;
const MAX_CACHE_ENTRIES = 25;
const UPSTREAM_TIMEOUT_MS = 18_000;
const MAX_WAYS = 40_000;
const MIN_REQUEST_INTERVAL_MS = 250;

const roadCache = new Map<string, CacheEntry>();
const inFlight = new Map<
  string,
  Promise<{ roads: RoadWay[]; turnRestrictions: RawTurnRestriction[] }>
>();

let throttleChain: Promise<void> = Promise.resolve();
let lastRequestMs = 0;

function scheduleRoadSlot(): Promise<void> {
  const slot = throttleChain.then(async () => {
    const now = Date.now();
    const waitMs = Math.max(0, MIN_REQUEST_INTERVAL_MS - (now - lastRequestMs));
    if (waitMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
    lastRequestMs = Date.now();
  });
  throttleChain = slot.catch(() => {});
  return slot;
}

function getCachedRoads(key: string): CacheEntry | null {
  const entry = roadCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.timestamp >= CACHE_TTL_MS) {
    roadCache.delete(key);
    return null;
  }
  roadCache.delete(key);
  roadCache.set(key, entry);
  return entry;
}

function setBoundedRoadCache(
  key: string,
  roads: RoadWay[],
  turnRestrictions: RawTurnRestriction[]
): void {
  if (roadCache.has(key)) {
    roadCache.delete(key);
  } else if (roadCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = roadCache.keys().next().value;
    if (oldestKey !== undefined) roadCache.delete(oldestKey);
  }
  roadCache.set(key, { timestamp: Date.now(), roads, turnRestrictions });
}

function parseMaxspeed(raw?: string): number | undefined {
  if (!raw) return undefined;
  const valStr = raw.toLowerCase().trim();
  const num = parseFloat(valStr);
  if (!Number.isFinite(num) || num <= 0) return undefined;
  return valStr.includes('mph') ? Math.round(num * 1.60934) : Math.round(num);
}

const VALID_RESTRICTION_KINDS = new Set<TurnRestrictionKind>([
  'no_right_turn',
  'no_left_turn',
  'no_u_turn',
  'no_straight_on',
  'only_right_turn',
  'only_left_turn',
  'only_straight_on',
]);

interface OverpassMember {
  type: 'node' | 'way' | 'relation';
  ref: number;
  role: string;
}

interface OverpassElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  nodes?: number[];
  members?: OverpassMember[];
  tags?: Record<string, string>;
}

function parseOverpassJson(elements: OverpassElement[]): {
  roads: RoadWay[];
  turnRestrictions: RawTurnRestriction[];
} {
  const nodeMap = new Map<number, [number, number]>();
  for (const el of elements) {
    if (
      el.type === 'node' &&
      typeof el.lat === 'number' &&
      typeof el.lon === 'number' &&
      Number.isFinite(el.lat) &&
      Number.isFinite(el.lon)
    ) {
      nodeMap.set(el.id, [el.lat, el.lon]);
    }
  }

  const roads: RoadWay[] = [];
  const turnRestrictions: RawTurnRestriction[] = [];

  for (const el of elements) {
    if (el.type === 'way' && el.tags?.highway && Array.isArray(el.nodes)) {
      const highwayType = el.tags.highway;
      if (['proposed', 'abandoned', 'construction', 'platform', 'raceway'].includes(highwayType)) {
        continue;
      }

      const points: [number, number][] = [];
      const nodeIds: number[] = [];
      for (const refId of el.nodes) {
        const coord = nodeMap.get(refId);
        if (coord) {
          points.push(coord);
          nodeIds.push(refId);
        }
      }

      if (points.length >= 2 && roads.length < MAX_WAYS) {
        roads.push({
          id: el.id,
          type: highwayType,
          points,
          nodeIds,
          oneway: el.tags.oneway,
          maxspeed: parseMaxspeed(el.tags.maxspeed),
          junction: el.tags.junction,
          access: el.tags.access,
          motorVehicle: el.tags.motor_vehicle,
          bicycle: el.tags.bicycle,
          foot: el.tags.foot,
          bridge: el.tags.bridge === 'yes' || el.tags.bridge === 'viaduct',
          tunnel: el.tags.tunnel === 'yes',
          name: el.tags.name,
        });
      }
      continue;
    }

    if (
      el.type === 'relation' &&
      el.tags?.type === 'restriction' &&
      el.tags.restriction &&
      Array.isArray(el.members)
    ) {
      const rawKind = el.tags.restriction as TurnRestrictionKind;
      const kind: TurnRestrictionKind = VALID_RESTRICTION_KINDS.has(rawKind)
        ? rawKind
        : 'prohibited';
      const fromMember = el.members.find((m) => m.role === 'from' && m.type === 'way');
      const viaMember = el.members.find((m) => m.role === 'via' && m.type === 'node');
      const toMember = el.members.find((m) => m.role === 'to' && m.type === 'way');

      if (fromMember && viaMember && toMember) {
        turnRestrictions.push({
          id: el.id,
          fromWayId: fromMember.ref,
          viaNodeOsmId: viaMember.ref,
          toWayId: toMember.ref,
          kind,
        });
      }
    }
  }

  return { roads, turnRestrictions };
}

async function fetchFromOverpass(
  south: number,
  west: number,
  north: number,
  east: number
): Promise<{ roads: RoadWay[]; turnRestrictions: RawTurnRestriction[] }> {
  const includeRestrictions = (north - south) * (east - west) <= 0.0005;
  const fullQuery = includeRestrictions
    ? `[out:json][timeout:18];way["highway"](${south},${west},${north},${east});out body;>;out skel qt;relation["type"="restriction"](${south},${west},${north},${east});out body;`
    : `[out:json][timeout:18];way["highway"](${south},${west},${north},${east});out body;>;out skel qt;`;

  const endpoints = overpassLoadBalancer.selectCandidateOrder();
  const baseAgent =
    process.env.NOMINATIM_USER_AGENT ||
    'PathfinderSimulator/2.0 (Next.js; OpenStreetMap routing tool)';

  let lastStatus = 502;
  let lastError = 'Overpass endpoints unavailable';

  for (let i = 0; i < endpoints.length; i++) {
    const endpoint = endpoints[i];
    await scheduleRoadSlot();

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);

    const reqStart = Date.now();
    overpassLoadBalancer.markRequestStart(endpoint);

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': baseAgent,
          Accept: 'application/json',
        },
        body: `data=${encodeURIComponent(fullQuery)}`,
        signal: controller.signal,
      });

      if (!response.ok) {
        overpassLoadBalancer.markRequestFailure(endpoint);
        lastStatus = response.status;
        lastError = `Overpass endpoint returned HTTP ${response.status}`;
        if (response.status === 429 || response.status >= 500) {
          const jitter = 150 + Math.floor(Math.random() * 200);
          await new Promise((resolve) => setTimeout(resolve, 200 + jitter));
          continue;
        }
        break;
      }

      const payload: unknown = await response.json();
      const elements = (payload as { elements?: OverpassElement[] })?.elements;
      if (!Array.isArray(elements)) {
        overpassLoadBalancer.markRequestFailure(endpoint);
        lastError = 'Invalid Overpass JSON payload';
        continue;
      }

      overpassLoadBalancer.markRequestSuccess(endpoint, Date.now() - reqStart);
      return parseOverpassJson(elements);
    } catch (err: unknown) {
      overpassLoadBalancer.markRequestFailure(endpoint);
      const isTimeout = (err as { name?: string })?.name === 'AbortError';
      if (isTimeout) {
        lastStatus = 504;
        lastError = 'Overpass mirror timed out';
      } else {
        lastError = err instanceof Error ? err.message : 'Overpass network failure';
      }
    } finally {
      clearTimeout(timeoutId);
    }
  }

  const error = new Error(lastError) as Error & { status?: number };
  error.status = lastStatus;
  throw error;
}

export async function GET(request: NextRequest) {
  const rateDecision = roadsRateLimiter.checkAndConsume(extractClientKey(request));
  const rlHeaders = buildRateLimitHeaders(rateDecision);
  if (!rateDecision.allowed) {
    return NextResponse.json(
      {
        error: `Road API rate limit exceeded. Try again in ${rateDecision.retryAfterSeconds}s.`,
      },
      { status: 429, headers: rlHeaders }
    );
  }

  const { searchParams } = new URL(request.url);

  const south = parseFloat(searchParams.get('south') || '');
  const west = parseFloat(searchParams.get('west') || '');
  const north = parseFloat(searchParams.get('north') || '');
  const east = parseFloat(searchParams.get('east') || '');

  if (
    !Number.isFinite(south) ||
    !Number.isFinite(west) ||
    !Number.isFinite(north) ||
    !Number.isFinite(east)
  ) {
    return NextResponse.json(
      { error: 'Missing or invalid bounding box coordinates (south, west, north, east).' },
      { status: 400, headers: rlHeaders }
    );
  }

  if (south < -90 || north > 90 || west < -180 || east > 180 || north <= south || east <= west) {
    return NextResponse.json(
      { error: 'Bounding box coordinates must satisfy -90 <= south < north <= 90 and -180 <= west < east <= 180.' },
      { status: 400, headers: rlHeaders }
    );
  }

  const latSpan = north - south;
  const lngSpan = east - west;

  if (latSpan <= 0.0001 || lngSpan <= 0.0001) {
    return NextResponse.json(
      { error: 'Bounding box is extremely tiny (<10m). Please draw a slightly larger box.' },
      { status: 400, headers: rlHeaders }
    );
  }

  if (latSpan > 0.30 || lngSpan > 0.40) {
    return NextResponse.json(
      { error: 'Selected region exceeds max metro fetch span (~33 km × 40 km). Please narrow slightly.' },
      { status: 400, headers: rlHeaders }
    );
  }

  const cacheKey = `${south.toFixed(4)},${west.toFixed(4)},${north.toFixed(4)},${east.toFixed(4)}`;
  const cached = getCachedRoads(cacheKey);
  if (cached) {
    return NextResponse.json(
      {
        success: true,
        cached: true,
        count: cached.roads.length,
        roads: cached.roads,
        turnRestrictions: cached.turnRestrictions,
      },
      { headers: rlHeaders }
    );
  }

  let pending = inFlight.get(cacheKey);
  if (!pending) {
    pending = (async () => {
      try {
        const result = await fetchFromOverpass(south, west, north, east);
        setBoundedRoadCache(cacheKey, result.roads, result.turnRestrictions);
        return result;
      } finally {
        inFlight.delete(cacheKey);
      }
    })();
    inFlight.set(cacheKey, pending);
  }

  try {
    const result = await pending;
    return NextResponse.json(
      {
        success: true,
        count: result.roads.length,
        roads: result.roads,
        turnRestrictions: result.turnRestrictions,
      },
      { headers: rlHeaders }
    );
  } catch (err: unknown) {
    const isAbort = (err as { name?: string })?.name === 'AbortError';
    const status =
      typeof (err as { status?: number })?.status === 'number'
        ? (err as { status: number }).status
        : isAbort
        ? 504
        : 502;
    return NextResponse.json(
      {
        error:
          status === 504 || isAbort
            ? 'Road network request timed out on Overpass mirrors. Try a slightly smaller area or retry in a few seconds.'
            : 'Failed to download road network from Overpass API mirrors.',
      },
      { status, headers: rlHeaders }
    );
  }
}
