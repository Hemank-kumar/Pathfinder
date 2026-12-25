export type CircuitState = 'closed' | 'open' | 'half_open';

export interface EndpointConfig {
  url: string;
  weight?: number;
}

export interface EndpointHealthSnapshot {
  url: string;
  host: string;
  weight: number;
  circuitState: CircuitState;
  activeConnections: number;
  totalRequests: number;
  totalSuccesses: number;
  totalFailures: number;
  consecutiveFailures: number;
  ewmaLatencyMs: number;
  rateLimitedUntilMs: number;
}

interface EndpointInternalState {
  url: string;
  host: string;
  weight: number;
  activeConnections: number;
  totalRequests: number;
  totalSuccesses: number;
  totalFailures: number;
  consecutiveFailures: number;
  ewmaLatencyMs: number;
  circuitState: CircuitState;
  circuitOpenedUntilMs: number;
  rateLimitedUntilMs: number;
  halfOpenProbing: boolean;
}

export interface FailureOptions {
  rateLimited?: boolean;
  retryAfterSeconds?: number;
  tripImmediately?: boolean;
}

const FAILURE_THRESHOLD = 3;
const CIRCUIT_COOLDOWN_MS = 30_000;
const EWMA_ALPHA = 0.3;
const DEFAULT_LATENCY_MS = 250;

/**
 * Latency-aware & weighted round-robin upstream load balancer with per-endpoint
 * circuit breaking and ordered failover selection.
 */
export class UpstreamLoadBalancer {
  private readonly nodes: EndpointInternalState[];
  private rrCursor = 0;

  constructor(endpoints: Array<string | EndpointConfig>) {
    this.nodes = endpoints.map((ep) => {
      const cfg = typeof ep === 'string' ? { url: ep, weight: 1 } : ep;
      let host = cfg.url;
      try {
        host = new URL(cfg.url).hostname;
      } catch {
        // retain fallback string
      }
      return {
        url: cfg.url,
        host,
        weight: Math.max(1, cfg.weight ?? 1),
        activeConnections: 0,
        totalRequests: 0,
        totalSuccesses: 0,
        totalFailures: 0,
        consecutiveFailures: 0,
        ewmaLatencyMs: DEFAULT_LATENCY_MS,
        circuitState: 'closed',
        circuitOpenedUntilMs: 0,
        rateLimitedUntilMs: 0,
        halfOpenProbing: false,
      };
    });
  }

  private refreshCircuits(nowMs: number): void {
    for (const node of this.nodes) {
      if (
        node.circuitState === 'open' &&
        nowMs >= node.circuitOpenedUntilMs &&
        nowMs >= node.rateLimitedUntilMs
      ) {
        node.circuitState = 'half_open';
        node.halfOpenProbing = false;
      }
    }
  }

  /**
   * Returns only eligible endpoints (open circuits & active rate-limit cooldowns are EXCLUDED)
   * ordered by lowest composite score (in-flight load + EWMA latency / weight).
   * Allows controlled single half-open recovery probes.
   */
  public selectCandidateOrder(nowMs: number = Date.now()): string[] {
    if (this.nodes.length === 0) return [];
    this.refreshCircuits(nowMs);

    const startOffset = this.rrCursor % this.nodes.length;
    this.rrCursor = (this.rrCursor + 1) % this.nodes.length;

    const eligible: Array<{ node: EndpointInternalState; rrOrder: number }> = [];
    for (let i = 0; i < this.nodes.length; i++) {
      const node = this.nodes[i];
      if (node.circuitState === 'open') continue;
      if (nowMs < node.rateLimitedUntilMs) continue;
      if (node.circuitState === 'half_open' && (node.halfOpenProbing || node.activeConnections > 0)) {
        continue;
      }
      eligible.push({
        node,
        rrOrder: (i - startOffset + this.nodes.length) % this.nodes.length,
      });
    }

    eligible.sort((a, b) => {
      // Prefer closed nodes over half-open probe nodes
      const aHalf = a.node.circuitState === 'half_open' ? 1 : 0;
      const bHalf = b.node.circuitState === 'half_open' ? 1 : 0;
      if (aHalf !== bHalf) return aHalf - bHalf;

      const scoreA =
        (a.node.ewmaLatencyMs + a.node.activeConnections * 150) / a.node.weight;
      const scoreB =
        (b.node.ewmaLatencyMs + b.node.activeConnections * 150) / b.node.weight;
      if (Math.abs(scoreA - scoreB) > 25) return scoreA - scoreB;
      return a.rrOrder - b.rrOrder;
    });

    return eligible.map((entry) => entry.node.url);
  }

  public getNextRetryAfterSeconds(nowMs: number = Date.now()): number {
    this.refreshCircuits(nowMs);
    let minWaitMs = Infinity;
    for (const node of this.nodes) {
      if (node.circuitState !== 'open' && nowMs >= node.rateLimitedUntilMs) {
        return 0;
      }
      const until = Math.max(node.circuitOpenedUntilMs, node.rateLimitedUntilMs);
      if (until > nowMs && until - nowMs < minWaitMs) {
        minWaitMs = until - nowMs;
      }
    }
    return Number.isFinite(minWaitMs) ? Math.max(1, Math.ceil(minWaitMs / 1000)) : 15;
  }

  public markRequestStart(url: string): void {
    const node = this.nodes.find((n) => n.url === url);
    if (!node) return;
    if (node.circuitState === 'half_open') {
      node.halfOpenProbing = true;
    }
    node.activeConnections++;
    node.totalRequests++;
  }

  public markRequestSuccess(url: string, latencyMs: number): void {
    const node = this.nodes.find((n) => n.url === url);
    if (!node) return;
    if (node.activeConnections > 0) node.activeConnections--;
    node.totalSuccesses++;
    node.consecutiveFailures = 0;
    node.circuitState = 'closed';
    node.circuitOpenedUntilMs = 0;
    node.rateLimitedUntilMs = 0;
    node.halfOpenProbing = false;
    const boundedLatency = Math.max(1, Math.min(60_000, latencyMs));
    node.ewmaLatencyMs =
      node.totalSuccesses === 1
        ? boundedLatency
        : EWMA_ALPHA * boundedLatency + (1 - EWMA_ALPHA) * node.ewmaLatencyMs;
  }

  public markRequestFailure(
    url: string,
    nowMs: number = Date.now(),
    tripOrOpts: boolean | FailureOptions = false
  ): void {
    const node = this.nodes.find((n) => n.url === url);
    if (!node) return;
    if (node.activeConnections > 0) node.activeConnections--;
    node.halfOpenProbing = false;
    node.totalFailures++;
    node.consecutiveFailures++;

    const opts: FailureOptions =
      typeof tripOrOpts === 'boolean' ? { tripImmediately: tripOrOpts } : tripOrOpts;

    if (opts.rateLimited) {
      const retrySec = Math.max(5, Math.min(180, opts.retryAfterSeconds ?? 30));
      node.rateLimitedUntilMs = Math.max(node.rateLimitedUntilMs, nowMs + retrySec * 1000);
      node.circuitState = 'open';
      node.circuitOpenedUntilMs = node.rateLimitedUntilMs;
      return;
    }

    if (
      opts.tripImmediately ||
      node.consecutiveFailures >= FAILURE_THRESHOLD ||
      node.circuitState === 'half_open'
    ) {
      node.circuitState = 'open';
      node.circuitOpenedUntilMs = nowMs + CIRCUIT_COOLDOWN_MS;
    }
  }

  public getDiagnosticsSnapshot(nowMs: number = Date.now()): EndpointHealthSnapshot[] {
    this.refreshCircuits(nowMs);
    return this.nodes.map((n) => ({
      url: n.url,
      host: n.host,
      weight: n.weight,
      circuitState: n.circuitState,
      activeConnections: n.activeConnections,
      totalRequests: n.totalRequests,
      totalSuccesses: n.totalSuccesses,
      totalFailures: n.totalFailures,
      consecutiveFailures: n.consecutiveFailures,
      ewmaLatencyMs: Number(n.ewmaLatencyMs.toFixed(1)),
      rateLimitedUntilMs: n.rateLimitedUntilMs,
    }));
  }

  public reset(): void {
    this.rrCursor = 0;
    for (const n of this.nodes) {
      n.activeConnections = 0;
      n.totalRequests = 0;
      n.totalSuccesses = 0;
      n.totalFailures = 0;
      n.consecutiveFailures = 0;
      n.ewmaLatencyMs = DEFAULT_LATENCY_MS;
      n.circuitState = 'closed';
      n.circuitOpenedUntilMs = 0;
      n.rateLimitedUntilMs = 0;
      n.halfOpenProbing = false;
    }
  }
}

export const DEFAULT_OVERPASS_ENDPOINTS: ReadonlyArray<EndpointConfig> = [
  { url: 'https://overpass.openstreetmap.fr/api/interpreter', weight: 6 },
  { url: 'https://overpass-api.de/api/interpreter', weight: 3 },
  { url: 'https://overpass.kumi.systems/api/interpreter', weight: 2 },
  { url: 'https://overpass.private.coffee/api/interpreter', weight: 2 },
];

export const ALLOWED_OVERPASS_HOSTS = new Set([
  'overpass.openstreetmap.fr',
  'overpass-api.de',
  'overpass.kumi.systems',
  'overpass.private.coffee',
  'overpass.openstreetmap.ru',
]);

export function resolveConfiguredOverpassEndpoints(): EndpointConfig[] {
  const configured = process.env.OVERPASS_API_URL?.trim();
  if (!configured) return [...DEFAULT_OVERPASS_ENDPOINTS];

  try {
    const parsed = new URL(configured);
    if (parsed.protocol === 'https:' && ALLOWED_OVERPASS_HOSTS.has(parsed.hostname)) {
      return [
        { url: configured, weight: 4 },
        ...DEFAULT_OVERPASS_ENDPOINTS.filter((ep) => ep.url !== configured),
      ];
    }
  } catch {
    // Ignore malformed env endpoint and fall back to safe defaults
  }
  return [...DEFAULT_OVERPASS_ENDPOINTS];
}

export const overpassLoadBalancer = new UpstreamLoadBalancer(
  resolveConfiguredOverpassEndpoints()
);
