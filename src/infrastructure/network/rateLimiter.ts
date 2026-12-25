import { NextRequest } from 'next/server';

export interface RateLimitDecision {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetEpochSeconds: number;
  retryAfterSeconds: number;
}

export interface RateLimiterStats {
  name: string;
  windowMs: number;
  maxRequests: number;
  activeTrackedClients: number;
  totalAllowed: number;
  totalRejected: number;
}

const MAX_TRACKED_CLIENTS = 5_000;

/**
 * Bounded sliding-window rate limiter per client key.
 * Evicts the oldest client record when cardinality reaches MAX_TRACKED_CLIENTS.
 */
export class SlidingWindowRateLimiter {
  private readonly name: string;
  private readonly windowMs: number;
  private readonly maxRequests: number;
  private readonly hits = new Map<string, number[]>();
  private totalAllowed = 0;
  private totalRejected = 0;

  constructor(name: string, maxRequests: number, windowMs: number) {
    this.name = name;
    this.maxRequests = Math.max(1, maxRequests);
    this.windowMs = Math.max(1_000, windowMs);
  }

  public checkAndConsume(clientKey: string, nowMs: number = Date.now()): RateLimitDecision {
    const windowStart = nowMs - this.windowMs;
    const prev = this.hits.get(clientKey) ?? [];
    const active = prev.filter((ts) => ts > windowStart);

    // Refresh LRU insertion order
    if (this.hits.has(clientKey)) {
      this.hits.delete(clientKey);
    } else if (this.hits.size >= MAX_TRACKED_CLIENTS) {
      const oldestKey = this.hits.keys().next().value;
      if (oldestKey !== undefined) {
        this.hits.delete(oldestKey);
      }
    }

    const oldestTs = active.length > 0 ? active[0] : nowMs;
    const resetMs = oldestTs + this.windowMs;
    const resetEpochSeconds = Math.ceil(resetMs / 1000);

    if (active.length >= this.maxRequests) {
      this.hits.set(clientKey, active);
      this.totalRejected++;
      const retryAfterSeconds = Math.max(1, Math.ceil((resetMs - nowMs) / 1000));
      return {
        allowed: false,
        limit: this.maxRequests,
        remaining: 0,
        resetEpochSeconds,
        retryAfterSeconds,
      };
    }

    active.push(nowMs);
    this.hits.set(clientKey, active);
    this.totalAllowed++;
    return {
      allowed: true,
      limit: this.maxRequests,
      remaining: Math.max(0, this.maxRequests - active.length),
      resetEpochSeconds,
      retryAfterSeconds: 0,
    };
  }

  public getStats(): RateLimiterStats {
    return {
      name: this.name,
      windowMs: this.windowMs,
      maxRequests: this.maxRequests,
      activeTrackedClients: this.hits.size,
      totalAllowed: this.totalAllowed,
      totalRejected: this.totalRejected,
    };
  }

  public reset(): void {
    this.hits.clear();
    this.totalAllowed = 0;
    this.totalRejected = 0;
  }
}

export function extractClientKey(request: NextRequest | Request): string {
  const fwd = request.headers.get('x-forwarded-for');
  if (fwd) {
    const first = fwd.split(',')[0]?.trim();
    if (first) return first.slice(0, 64);
  }
  const realIp = request.headers.get('x-real-ip')?.trim();
  if (realIp) return realIp.slice(0, 64);
  return 'local-client';
}

export function buildRateLimitHeaders(
  decision: RateLimitDecision
): Record<string, string> {
  const headers: Record<string, string> = {
    'X-RateLimit-Limit': String(decision.limit),
    'X-RateLimit-Remaining': String(decision.remaining),
    'X-RateLimit-Reset': String(decision.resetEpochSeconds),
  };
  if (!decision.allowed) {
    headers['Retry-After'] = String(decision.retryAfterSeconds);
  }
  return headers;
}

export const geocodeRateLimiter = new SlidingWindowRateLimiter('geocode', 30, 60_000);
export const roadsRateLimiter = new SlidingWindowRateLimiter('roads', 20, 60_000);
export const upstreamRoadsRateLimiter = new SlidingWindowRateLimiter(
  'roads-upstream',
  10,
  60_000
);
