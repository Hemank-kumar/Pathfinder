import { NextResponse } from 'next/server';
import {
  geocodeRateLimiter,
  roadsRateLimiter,
  upstreamRoadsRateLimiter,
} from '@/infrastructure/network/rateLimiter';
import { overpassLoadBalancer } from '@/infrastructure/network/loadBalancer';

export async function GET() {
  const endpoints = overpassLoadBalancer.getDiagnosticsSnapshot();
  const anyHealthy = endpoints.some((e) => e.circuitState !== 'open');

  return NextResponse.json({
    status: anyHealthy ? 'ok' : 'degraded',
    timestampIso: new Date().toISOString(),
    loadBalancer: {
      strategy: 'weighted-latency-ewma-with-circuit-breaker',
      endpoints,
    },
    rateLimiters: {
      geocode: geocodeRateLimiter.getStats(),
      roads: roadsRateLimiter.getStats(),
      upstreamRoads: upstreamRoadsRateLimiter.getStats(),
    },
  });
}
