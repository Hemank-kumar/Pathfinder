import { MapBounds, RawTurnRestriction, RoadWay, TurnRestrictionKind } from '@/domain/types';
import { overpassLoadBalancer } from './loadBalancer';

export type RoadApiErrorCode =
  | 'LOCAL_RATE_LIMITED'
  | 'UPSTREAM_RATE_LIMITED'
  | 'UPSTREAM_TIMEOUT'
  | 'NETWORK_UNAVAILABLE'
  | 'INVALID_BOUNDS'
  | 'AREA_TOO_LARGE'
  | 'EMPTY_NETWORK'
  | 'INCOMPLETE_NETWORK'
  | 'GRAPH_BUILD_FAILED';

export interface RoadFetchDiagnostic {
  requestId: string;
  provider: string;
  attempt: number;
  cacheStatus: 'hit' | 'covering_hit' | 'stale_fallback' | 'miss';
  httpStatus: number;
  queueWaitMs: number;
  fetchMs: number;
  parseMs: number;
  ways: number;
  nodes: number;
  restrictions: number;
  failureReason?: string;
  retryAfterSec?: number;
}

export interface RoadExtractPayload {
  roads: RoadWay[];
  turnRestrictions: RawTurnRestriction[];
  waysTruncated: boolean;
  turnRestrictionsOmitted: boolean;
  nodeCountRaw: number;
  bounds: MapBounds;
}

export interface RoadCacheEntry {
  timestamp: number;
  payload: RoadExtractPayload;
}

export class RoadProviderError extends Error {
  public readonly status: number;
  public readonly code: RoadApiErrorCode;
  public readonly retryAfter?: number;
  public readonly retryable: boolean;
  public readonly source: string;
  public readonly diagnostics: RoadFetchDiagnostic[];

  constructor(params: {
    status: number;
    code: RoadApiErrorCode;
    message: string;
    retryAfter?: number;
    retryable: boolean;
    source?: string;
    diagnostics?: RoadFetchDiagnostic[];
  }) {
    super(params.message);
    this.name = 'RoadProviderError';
    this.status = params.status;
    this.code = params.code;
    this.retryAfter = params.retryAfter;
    this.retryable = params.retryable;
    this.source = params.source ?? 'overpass';
    this.diagnostics = params.diagnostics ?? [];
  }
}

const CACHE_TTL_MS = 60 * 60 * 1000;
const STALE_FALLBACK_MAX_MS = 24 * 60 * 60 * 1000;
const MAX_CACHE_ENTRIES = 30;
const UPSTREAM_TIMEOUT_MS = 10_000;
const TOTAL_FAILOVER_BUDGET_MS = 16_000;
const MAX_ATTEMPTS_PER_REQUEST = 2;
export const MAX_WAYS = 40_000;
export const TURN_RESTRICTION_MAX_SPAN_PRODUCT = 0.004;
const MIN_REQUEST_INTERVAL_MS = 250;

const roadCache = new Map<string, RoadCacheEntry>();
const inFlight = new Map<
  string,
  Promise<{ payload: RoadExtractPayload; diagnostics: RoadFetchDiagnostic[] }>
>();

let throttleChain: Promise<void> = Promise.resolve();
let lastRequestMs = 0;
let reqSeq = 0;

function nextRequestId(): string {
  reqSeq = (reqSeq + 1) % 1_000_000;
  return `road_${Date.now().toString(36)}_${reqSeq}`;
}

export function resetOverpassServiceForTests(): void {
  roadCache.clear();
  inFlight.clear();
}

export function normalizeRoadCacheKey(bounds: MapBounds): string {
  return `${bounds.south.toFixed(4)},${bounds.west.toFixed(4)},${bounds.north.toFixed(4)},${bounds.east.toFixed(4)}`;
}

function scheduleRoadSlot(): Promise<number> {
  const queuedAt = Date.now();
  const slot = throttleChain.then(async () => {
    const now = Date.now();
    const waitMs = Math.min(
      MIN_REQUEST_INTERVAL_MS,
      Math.max(0, MIN_REQUEST_INTERVAL_MS - (now - lastRequestMs))
    );
    if (waitMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
    lastRequestMs = Date.now();
    return Date.now() - queuedAt;
  });
  throttleChain = slot.then(
    () => undefined,
    () => undefined
  );
  return slot;
}

export function parseRetryAfterSeconds(header: string | null): number | undefined {
  if (!header) return undefined;
  const trimmed = header.trim();
  const numeric = Number(trimmed);
  if (Number.isFinite(numeric) && numeric >= 0) {
    return Math.max(1, Math.min(300, Math.ceil(numeric)));
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    const delta = Math.ceil((dateMs - Date.now()) / 1000);
    return Math.max(1, Math.min(300, delta));
  }
  return undefined;
}

function getFreshCachedEntry(key: string): RoadCacheEntry | null {
  const entry = roadCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.timestamp >= CACHE_TTL_MS) {
    return null;
  }
  roadCache.delete(key);
  roadCache.set(key, entry);
  return entry;
}

function getStaleCachedEntry(key: string): RoadCacheEntry | null {
  const entry = roadCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.timestamp >= STALE_FALLBACK_MAX_MS) {
    roadCache.delete(key);
    return null;
  }
  return entry;
}

function findCoveringCacheEntry(bounds: MapBounds): RoadCacheEntry | null {
  const eps = 1e-4;
  const now = Date.now();
  for (const entry of roadCache.values()) {
    if (now - entry.timestamp >= CACHE_TTL_MS) continue;
    const b = entry.payload.bounds;
    if (
      b.south <= bounds.south + eps &&
      b.west <= bounds.west + eps &&
      b.north >= bounds.north - eps &&
      b.east >= bounds.east - eps
    ) {
      return entry;
    }
  }
  return null;
}

function setBoundedRoadCache(key: string, payload: RoadExtractPayload): void {
  if (roadCache.has(key)) {
    roadCache.delete(key);
  } else if (roadCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = roadCache.keys().next().value;
    if (oldestKey !== undefined) roadCache.delete(oldestKey);
  }
  roadCache.set(key, { timestamp: Date.now(), payload });
}

function filterPayloadToBounds(
  payload: RoadExtractPayload,
  bounds: MapBounds
): RoadExtractPayload {
  const pad = 0.0005;
  const roads = payload.roads.filter((way) =>
    way.points.some(
      ([lat, lng]) =>
        lat >= bounds.south - pad &&
        lat <= bounds.north + pad &&
        lng >= bounds.west - pad &&
        lng <= bounds.east + pad
    )
  );
  const keptWayIds = new Set(roads.map((w) => w.id));
  const turnRestrictions = payload.turnRestrictions.filter(
    (tr) => keptWayIds.has(tr.fromWayId) && keptWayIds.has(tr.toWayId)
  );
  return {
    roads,
    turnRestrictions,
    waysTruncated: payload.waysTruncated,
    turnRestrictionsOmitted: payload.turnRestrictionsOmitted,
    nodeCountRaw: payload.nodeCountRaw,
    bounds,
  };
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

export function parseOverpassPayload(
  elements: OverpassElement[],
  bounds: MapBounds,
  turnRestrictionsOmitted: boolean
): RoadExtractPayload {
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
  let waysTruncated = false;

  for (const el of elements) {
    if (el.type === 'way' && el.tags?.highway && Array.isArray(el.nodes)) {
      const highwayType = el.tags.highway;
      if (
        ['proposed', 'abandoned', 'construction', 'platform', 'raceway'].includes(
          highwayType
        )
      ) {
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

      if (points.length >= 2) {
        if (roads.length >= MAX_WAYS) {
          waysTruncated = true;
          continue;
        }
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

  return {
    roads,
    turnRestrictions,
    waysTruncated,
    turnRestrictionsOmitted,
    nodeCountRaw: nodeMap.size,
    bounds,
  };
}

function logDiagnostic(diag: RoadFetchDiagnostic): void {
  if (process.env.NODE_ENV !== 'test') {
    console.info('[api/roads]', JSON.stringify(diag));
  }
}

async function fetchFromOverpass(
  requestId: string,
  bounds: MapBounds
): Promise<{ payload: RoadExtractPayload; diagnostics: RoadFetchDiagnostic[] }> {
  const { south, west, north, east } = bounds;
  const includeRestrictions =
    (north - south) * (east - west) <= TURN_RESTRICTION_MAX_SPAN_PRODUCT;
  const fullQuery = includeRestrictions
    ? `[out:json][timeout:14];way["highway"](${south},${west},${north},${east});out body;>;out skel qt;relation["type"="restriction"](${south},${west},${north},${east});out body;`
    : `[out:json][timeout:14];way["highway"](${south},${west},${north},${east});out body;>;out skel qt;`;

  const candidates = overpassLoadBalancer.selectCandidateOrder();
  const baseAgent =
    process.env.NOMINATIM_USER_AGENT ||
    'PathfinderSimulator/2.0 (Next.js; OpenStreetMap routing tool)';
  const diagnostics: RoadFetchDiagnostic[] = [];

  if (candidates.length === 0) {
    const retryAfter = overpassLoadBalancer.getNextRetryAfterSeconds();
    const diag: RoadFetchDiagnostic = {
      requestId,
      provider: 'none-available',
      attempt: 0,
      cacheStatus: 'miss',
      httpStatus: 429,
      queueWaitMs: 0,
      fetchMs: 0,
      parseMs: 0,
      ways: 0,
      nodes: 0,
      restrictions: 0,
      failureReason: 'All Overpass mirror circuits open or cooling down',
      retryAfterSec: retryAfter,
    };
    diagnostics.push(diag);
    logDiagnostic(diag);
    throw new RoadProviderError({
      status: 429,
      code: 'UPSTREAM_RATE_LIMITED',
      message: `All Overpass mirrors are cooling down after rate limits or failures. Retry in ${retryAfter}s or load an offline city.`,
      retryAfter,
      retryable: true,
      diagnostics,
    });
  }

  let lastStatus = 502;
  let lastCode: RoadApiErrorCode = 'NETWORK_UNAVAILABLE';
  let lastMessage = 'Failed to fetch road network from Overpass mirrors.';
  let lastRetryAfter: number | undefined;
  const overallStart = Date.now();
  const attemptLimit = Math.min(MAX_ATTEMPTS_PER_REQUEST, candidates.length);

  for (let i = 0; i < attemptLimit; i++) {
    if (i > 0 && Date.now() - overallStart >= TOTAL_FAILOVER_BUDGET_MS) {
      break;
    }

    const endpoint = candidates[i];
    let host = endpoint;
    try {
      host = new URL(endpoint).hostname;
    } catch {
      // keep raw string
    }

    const queueWaitMs = await scheduleRoadSlot();
    const remainingBudget = Math.max(
      2500,
      TOTAL_FAILOVER_BUDGET_MS - (Date.now() - overallStart)
    );
    const timeoutMs = Math.min(UPSTREAM_TIMEOUT_MS, remainingBudget);
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    const fetchStart = Date.now();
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

      const fetchMs = Date.now() - fetchStart;

      if (!response.ok) {
        const retryAfter = parseRetryAfterSeconds(response.headers.get('retry-after'));
        const is429 = response.status === 429;
        overpassLoadBalancer.markRequestFailure(endpoint, Date.now(), {
          rateLimited: is429,
          retryAfterSeconds: retryAfter,
          tripImmediately: is429,
        });

        lastStatus = response.status;
        lastRetryAfter = retryAfter ?? (is429 ? 30 : undefined);
        lastCode = is429
          ? 'UPSTREAM_RATE_LIMITED'
          : response.status === 504
          ? 'UPSTREAM_TIMEOUT'
          : 'NETWORK_UNAVAILABLE';
        lastMessage = is429
          ? `Overpass provider (${host}) rate limited this request (HTTP 429).`
          : `Overpass provider (${host}) returned HTTP ${response.status}.`;

        const diag: RoadFetchDiagnostic = {
          requestId,
          provider: host,
          attempt: i + 1,
          cacheStatus: 'miss',
          httpStatus: response.status,
          queueWaitMs,
          fetchMs,
          parseMs: 0,
          ways: 0,
          nodes: 0,
          restrictions: 0,
          failureReason: lastMessage,
          retryAfterSec: lastRetryAfter,
        };
        diagnostics.push(diag);
        logDiagnostic(diag);

        // Do not loop across mirrors when upstream explicitly tells us to back off long,
        // or if another attempt wouldn't fit comfortably in budget.
        if (response.status >= 400 && response.status < 500 && !is429) {
          break;
        }
        if (is429 && retryAfter && retryAfter > 10) {
          break;
        }
        if (i + 1 < attemptLimit) {
          const backoffMs = 250 + Math.floor(Math.random() * 250);
          await new Promise((resolve) => setTimeout(resolve, backoffMs));
        }
        continue;
      }

      const parseStart = Date.now();
      let payloadJson: unknown;
      try {
        payloadJson = await response.json();
      } catch {
        overpassLoadBalancer.markRequestFailure(endpoint, Date.now(), {
          tripImmediately: true,
        });
        lastStatus = 502;
        lastCode = 'INCOMPLETE_NETWORK';
        lastMessage = `Overpass provider (${host}) returned malformed JSON.`;
        const diag: RoadFetchDiagnostic = {
          requestId,
          provider: host,
          attempt: i + 1,
          cacheStatus: 'miss',
          httpStatus: 200,
          queueWaitMs,
          fetchMs,
          parseMs: Date.now() - parseStart,
          ways: 0,
          nodes: 0,
          restrictions: 0,
          failureReason: lastMessage,
        };
        diagnostics.push(diag);
        logDiagnostic(diag);
        continue;
      }

      const typedPayload = payloadJson as {
        remark?: unknown;
        elements?: OverpassElement[];
      };

      if (typeof typedPayload?.remark === 'string' && typedPayload.remark.trim().length > 0) {
        const remarkLower = typedPayload.remark.toLowerCase();
        if (
          remarkLower.includes('timed out') ||
          remarkLower.includes('timeout') ||
          remarkLower.includes('out of memory') ||
          remarkLower.includes('runtime error')
        ) {
          overpassLoadBalancer.markRequestFailure(endpoint, Date.now());
          lastStatus = 504;
          lastCode = remarkLower.includes('timed out') || remarkLower.includes('timeout')
            ? 'UPSTREAM_TIMEOUT'
            : 'INCOMPLETE_NETWORK';
          lastMessage = `Overpass runtime remark: ${typedPayload.remark.trim()}`;
          const diag: RoadFetchDiagnostic = {
            requestId,
            provider: host,
            attempt: i + 1,
            cacheStatus: 'miss',
            httpStatus: 200,
            queueWaitMs,
            fetchMs,
            parseMs: Date.now() - parseStart,
            ways: 0,
            nodes: 0,
            restrictions: 0,
            failureReason: lastMessage,
          };
          diagnostics.push(diag);
          logDiagnostic(diag);
          continue;
        }
      }

      if (!Array.isArray(typedPayload?.elements)) {
        overpassLoadBalancer.markRequestFailure(endpoint, Date.now(), {
          tripImmediately: true,
        });
        lastStatus = 502;
        lastCode = 'INCOMPLETE_NETWORK';
        lastMessage = `Overpass provider (${host}) payload missing elements array.`;
        const diag: RoadFetchDiagnostic = {
          requestId,
          provider: host,
          attempt: i + 1,
          cacheStatus: 'miss',
          httpStatus: 200,
          queueWaitMs,
          fetchMs,
          parseMs: Date.now() - parseStart,
          ways: 0,
          nodes: 0,
          restrictions: 0,
          failureReason: lastMessage,
        };
        diagnostics.push(diag);
        logDiagnostic(diag);
        continue;
      }

      const extracted = parseOverpassPayload(
        typedPayload.elements,
        bounds,
        !includeRestrictions
      );
      const parseMs = Date.now() - parseStart;
      overpassLoadBalancer.markRequestSuccess(endpoint, fetchMs);

      const diag: RoadFetchDiagnostic = {
        requestId,
        provider: host,
        attempt: i + 1,
        cacheStatus: 'miss',
        httpStatus: 200,
        queueWaitMs,
        fetchMs,
        parseMs,
        ways: extracted.roads.length,
        nodes: extracted.nodeCountRaw,
        restrictions: extracted.turnRestrictions.length,
      };
      diagnostics.push(diag);
      logDiagnostic(diag);
      return { payload: extracted, diagnostics };
    } catch (err: unknown) {
      const fetchMs = Date.now() - fetchStart;
      const isTimeout = (err as { name?: string })?.name === 'AbortError';
      overpassLoadBalancer.markRequestFailure(endpoint, Date.now());
      lastStatus = isTimeout ? 504 : 502;
      lastCode = isTimeout ? 'UPSTREAM_TIMEOUT' : 'NETWORK_UNAVAILABLE';
      lastMessage = isTimeout
        ? `Overpass provider (${host}) timed out after ${timeoutMs}ms.`
        : err instanceof Error
        ? err.message
        : 'Overpass network failure';
      const diag: RoadFetchDiagnostic = {
        requestId,
        provider: host,
        attempt: i + 1,
        cacheStatus: 'miss',
        httpStatus: lastStatus,
        queueWaitMs,
        fetchMs,
        parseMs: 0,
        ways: 0,
        nodes: 0,
        restrictions: 0,
        failureReason: lastMessage,
      };
      diagnostics.push(diag);
      logDiagnostic(diag);
    } finally {
      clearTimeout(timeoutId);
    }
  }

  throw new RoadProviderError({
    status: lastStatus,
    code: lastCode,
    message: lastMessage,
    retryAfter: lastRetryAfter,
    retryable: lastStatus === 429 || lastStatus >= 500,
    diagnostics,
  });
}

export async function resolveRoadNetworkForBounds(
  bounds: MapBounds
): Promise<{
  payload: RoadExtractPayload;
  cached: boolean;
  stale: boolean;
  coveringCacheHit: boolean;
  requestId: string;
  diagnostics: RoadFetchDiagnostic[];
}> {
  const requestId = nextRequestId();
  const cacheKey = normalizeRoadCacheKey(bounds);

  // 1. Exact server cache hit (zero upstream calls, zero rate-limit penalty)
  const fresh = getFreshCachedEntry(cacheKey);
  if (fresh) {
    const diag: RoadFetchDiagnostic = {
      requestId,
      provider: 'server-cache',
      attempt: 0,
      cacheStatus: 'hit',
      httpStatus: 200,
      queueWaitMs: 0,
      fetchMs: 0,
      parseMs: 0,
      ways: fresh.payload.roads.length,
      nodes: fresh.payload.nodeCountRaw,
      restrictions: fresh.payload.turnRestrictions.length,
    };
    return {
      payload: fresh.payload,
      cached: true,
      stale: false,
      coveringCacheHit: false,
      requestId,
      diagnostics: [diag],
    };
  }

  // 2. Covering cached region reuse
  const covering = findCoveringCacheEntry(bounds);
  if (covering) {
    const sliced = filterPayloadToBounds(covering.payload, bounds);
    if (sliced.roads.length > 0) {
      const diag: RoadFetchDiagnostic = {
        requestId,
        provider: 'server-covering-cache',
        attempt: 0,
        cacheStatus: 'covering_hit',
        httpStatus: 200,
        queueWaitMs: 0,
        fetchMs: 0,
        parseMs: 0,
        ways: sliced.roads.length,
        nodes: sliced.nodeCountRaw,
        restrictions: sliced.turnRestrictions.length,
      };
      return {
        payload: sliced,
        cached: true,
        stale: false,
        coveringCacheHit: true,
        requestId,
        diagnostics: [diag],
      };
    }
  }

  // 3. Deduplicate concurrent in-flight fetches for identical normalized bounds
  let pending = inFlight.get(cacheKey);
  if (!pending) {
    pending = (async () => {
      try {
        const res = await fetchFromOverpass(requestId, bounds);
        setBoundedRoadCache(cacheKey, res.payload);
        return res;
      } finally {
        inFlight.delete(cacheKey);
      }
    })();
    inFlight.set(cacheKey, pending);
  }

  try {
    const res = await pending;
    return {
      payload: res.payload,
      cached: false,
      stale: false,
      coveringCacheHit: false,
      requestId,
      diagnostics: res.diagnostics,
    };
  } catch (err) {
    // 4. Stale cache fallback during upstream outages or 429 rate limiting
    const stale = getStaleCachedEntry(cacheKey);
    if (stale) {
      const diag: RoadFetchDiagnostic = {
        requestId,
        provider: 'server-stale-cache',
        attempt: 0,
        cacheStatus: 'stale_fallback',
        httpStatus: 200,
        queueWaitMs: 0,
        fetchMs: 0,
        parseMs: 0,
        ways: stale.payload.roads.length,
        nodes: stale.payload.nodeCountRaw,
        restrictions: stale.payload.turnRestrictions.length,
        failureReason:
          err instanceof Error ? err.message : 'Upstream failed; served stale cache',
      };
      return {
        payload: stale.payload,
        cached: true,
        stale: true,
        coveringCacheHit: false,
        requestId,
        diagnostics: [diag],
      };
    }
    throw err;
  }
}

export function canServeFromServerCache(bounds: MapBounds): boolean {
  const key = normalizeRoadCacheKey(bounds);
  return getFreshCachedEntry(key) !== null || findCoveringCacheEntry(bounds) !== null;
}
