import { describe, expect, it, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { GET as healthGET } from '@/app/api/health/route';
import { GET as roadsGET } from '@/app/api/roads/route';
import { UpstreamLoadBalancer } from '@/infrastructure/network/loadBalancer';
import {
  SlidingWindowRateLimiter,
  buildRateLimitHeaders,
  roadsRateLimiter,
} from '@/infrastructure/network/rateLimiter';

describe('SlidingWindowRateLimiter', () => {
  beforeEach(() => {
    roadsRateLimiter.reset();
  });

  it('enforces per-client request quota and emits HTTP rate-limit headers', () => {
    const limiter = new SlidingWindowRateLimiter('test', 3, 10_000);
    const t0 = 100_000;

    const d1 = limiter.checkAndConsume('10.0.0.1', t0);
    const d2 = limiter.checkAndConsume('10.0.0.1', t0 + 500);
    const d3 = limiter.checkAndConsume('10.0.0.1', t0 + 1000);
    const d4 = limiter.checkAndConsume('10.0.0.1', t0 + 1500);

    expect(d1.allowed).toBe(true);
    expect(d1.remaining).toBe(2);
    expect(d2.allowed).toBe(true);
    expect(d3.remaining).toBe(0);
    expect(d4.allowed).toBe(false);
    expect(d4.retryAfterSeconds).toBeGreaterThanOrEqual(1);

    const headers = buildRateLimitHeaders(d4);
    expect(headers['X-RateLimit-Limit']).toBe('3');
    expect(headers['X-RateLimit-Remaining']).toBe('0');
    expect(headers['Retry-After']).toBeDefined();

    // Independent client IP stays unaffected
    const otherClient = limiter.checkAndConsume('10.0.0.2', t0 + 1500);
    expect(otherClient.allowed).toBe(true);

    // Recovers after window elapses
    const recovered = limiter.checkAndConsume('10.0.0.1', t0 + 11_000);
    expect(recovered.allowed).toBe(true);
  });

  it('/api/roads returns 429 Too Many Requests when a client exceeds rate limit', async () => {
    for (let i = 0; i < 20; i++) {
      const req = new NextRequest('http://localhost/api/roads', {
        headers: { 'x-forwarded-for': '203.0.113.77' },
      });
      await roadsGET(req);
    }
    const blockedReq = new NextRequest('http://localhost/api/roads', {
      headers: { 'x-forwarded-for': '203.0.113.77' },
    });
    const res = await roadsGET(blockedReq);
    expect(res.status).toBe(429);
    expect(res.headers.get('Retry-After')).not.toBeNull();
    expect(res.headers.get('X-RateLimit-Remaining')).toBe('0');
    roadsRateLimiter.reset();
  });
});

describe('UpstreamLoadBalancer & /api/health', () => {
  it('routes toward lower-latency weighted nodes and opens circuit on repeated failures', () => {
    const lb = new UpstreamLoadBalancer([
      { url: 'https://overpass-api.de/api/interpreter', weight: 2 },
      { url: 'https://overpass.kumi.systems/api/interpreter', weight: 2 },
    ]);

    const t0 = 50_000;
    lb.markRequestStart('https://overpass-api.de/api/interpreter');
    lb.markRequestSuccess('https://overpass-api.de/api/interpreter', 900);

    lb.markRequestStart('https://overpass.kumi.systems/api/interpreter');
    lb.markRequestSuccess('https://overpass.kumi.systems/api/interpreter', 120);

    const ordered = lb.selectCandidateOrder(t0);
    expect(ordered[0]).toBe('https://overpass.kumi.systems/api/interpreter');

    // Trigger 3 consecutive failures to open circuit breaker on second node
    for (let i = 0; i < 3; i++) {
      lb.markRequestStart('https://overpass.kumi.systems/api/interpreter');
      lb.markRequestFailure('https://overpass.kumi.systems/api/interpreter', t0 + i * 100);
    }

    const afterFailures = lb.selectCandidateOrder(t0 + 500);
    expect(afterFailures[0]).toBe('https://overpass-api.de/api/interpreter');

    const snap = lb.getDiagnosticsSnapshot(t0 + 500);
    const kumi = snap.find((s) => s.host === 'overpass.kumi.systems')!;
    expect(kumi.circuitState).toBe('open');

    // Half-open recovery probe after 30s cooldown
    const halfOpenSnap = lb.getDiagnosticsSnapshot(t0 + 35_000);
    expect(halfOpenSnap.find((s) => s.host === 'overpass.kumi.systems')!.circuitState).toBe(
      'half_open'
    );
  });

  it('/api/health exposes load balancer and rate limiter diagnostics without secrets', async () => {
    const res = await healthGET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(['ok', 'degraded']).toContain(body.status);
    expect(body.loadBalancer.endpoints.length).toBeGreaterThanOrEqual(3);
    expect(body.rateLimiters.geocode.maxRequests).toBe(30);
    expect(body.rateLimiters.roads.maxRequests).toBe(20);
  });
});
