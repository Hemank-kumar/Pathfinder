'use client';

import React, { useCallback, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  BarChart3,
  BookOpen,
  Columns2,
  Compass,
  Database,
  Grid,
  Keyboard,
  RefreshCw,
  Route,
  Shuffle,
  Sparkles,
  TrafficCone,
  X,
} from 'lucide-react';
import { Badge, Button } from '@/components/ui';
import { pickDeterministicReachablePair } from '@/domain/comparison/comparisonEngine';
import { BUNDLED_DATASETS } from '@/infrastructure/datasets/bundledDatasets';
import { EndpointHealthSnapshot } from '@/infrastructure/network/loadBalancer';
import { RateLimiterStats } from '@/infrastructure/network/rateLimiter';
import { useSimStore } from '@/store/useSimStore';

interface HealthPayload {
  status: 'ok' | 'degraded';
  timestampIso: string;
  loadBalancer: {
    strategy: string;
    endpoints: EndpointHealthSnapshot[];
  };
  rateLimiters: {
    geocode: RateLimiterStats;
    roads: RateLimiterStats;
  };
}

const WORKSPACES = [
  { href: '/', label: 'Simulator', icon: Route, active: true },
  { href: '/sandbox', label: 'Grid Lab', icon: Grid, active: false },
  { href: '/compare', label: 'Compare', icon: Columns2, active: false },
  { href: '/benchmark', label: 'Benchmark', icon: BarChart3, active: false },
  { href: '/scenarios', label: 'Scenarios', icon: TrafficCone, active: false },
  { href: '/analysis', label: 'Analysis', icon: Compass, active: false },
  { href: '/learn', label: 'Learn', icon: BookOpen, active: false },
  { href: '/datasets', label: 'Datasets', icon: Database, active: false },
] as const;

export function HomeWorkspaceStrip() {
  const roadGraph = useSimStore((s) => s.roadGraph);
  const travelProfile = useSimStore((s) => s.travelProfile);
  const loadBundledDataset = useSimStore((s) => s.loadBundledDataset);
  const setStartCoord = useSimStore((s) => s.setStartCoord);
  const setEndCoord = useSimStore((s) => s.setEndCoord);
  const setToastMessage = useSimStore((s) => s.setToastMessage);

  const [demoLoading, setDemoLoading] = useState(false);
  const [pairSeed, setPairSeed] = useState(11);
  const [healthOpen, setHealthOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [healthData, setHealthData] = useState<HealthPayload | null>(null);
  const [healthLoading, setHealthLoading] = useState(false);

  const refreshHealth = useCallback(async () => {
    setHealthLoading(true);
    try {
      const res = await fetch('/api/health');
      if (res.ok) {
        const data: HealthPayload = await res.json();
        setHealthData(data);
      }
    } catch {
      // Ignore transient network failures during diagnostic fetch
    } finally {
      setHealthLoading(false);
    }
  }, []);

  const handleLoadQuickDemo = async () => {
    setDemoLoading(true);
    try {
      const paris = BUNDLED_DATASETS[0];
      const ok = await loadBundledDataset(paris);
      if (ok) {
        const g = useSimStore.getState().roadGraph;
        if (g) {
          const pair = pickDeterministicReachablePair(g, travelProfile, 42);
          if (pair) {
            setStartCoord(
              { lat: g.nodeLats[pair.startNode], lng: g.nodeLngs[pair.startNode] },
              null,
              pair.startNode
            );
            setEndCoord(
              { lat: g.nodeLats[pair.endNode], lng: g.nodeLngs[pair.endNode] },
              null,
              pair.endNode
            );
            setToastMessage('Paris Offline Demo ready — press Run road exploration.');
          }
        }
      }
    } finally {
      setDemoLoading(false);
    }
  };

  const handleAutoPickPair = () => {
    if (!roadGraph) return;
    const nextSeed = pairSeed + 1;
    setPairSeed(nextSeed);
    const pair = pickDeterministicReachablePair(roadGraph, travelProfile, nextSeed);
    if (pair) {
      setStartCoord(
        {
          lat: roadGraph.nodeLats[pair.startNode],
          lng: roadGraph.nodeLngs[pair.startNode],
        },
        null,
        pair.startNode
      );
      setEndCoord(
        {
          lat: roadGraph.nodeLats[pair.endNode],
          lng: roadGraph.nodeLngs[pair.endNode],
        },
        null,
        pair.endNode
      );
      setToastMessage(`Auto-selected reachable endpoints (seed #${nextSeed}).`);
    }
  };

  return (
    <>
      <nav
        aria-label="Platform workspaces and quick tools"
        className="h-10 w-full bg-surface-2 border-b border-line px-3 flex items-center justify-between gap-2 shrink-0 overflow-x-auto select-none z-20"
      >
        <div className="flex items-center gap-1 shrink-0">
          {WORKSPACES.map(({ href, label, icon: Icon, active }) => (
            <Link
              key={href}
              href={href}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs transition-colors whitespace-nowrap ${
                active
                  ? 'bg-surface border border-line text-fg font-semibold shadow-2xs'
                  : 'text-fg-muted hover:text-fg hover:bg-surface'
              }`}
            >
              <Icon size={13} />
              <span>{label}</span>
            </Link>
          ))}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {!roadGraph ? (
            <button
              type="button"
              disabled={demoLoading}
              onClick={() => void handleLoadQuickDemo()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-primary/30 bg-surface text-xs font-medium text-fg hover:bg-surface-3 disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              <Sparkles size={13} />
              <span>{demoLoading ? 'Loading Demo...' : '1-Click Paris Demo'}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={handleAutoPickPair}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-line bg-surface text-xs text-fg-muted hover:text-fg transition-colors whitespace-nowrap"
            >
              <Shuffle size={13} />
              <span>Random Route Pair</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setHealthOpen(true);
              void refreshHealth();
            }}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-line bg-surface text-xs text-fg-muted hover:text-fg transition-colors whitespace-nowrap"
          >
            <Activity size={13} />
            <span>API &amp; Load Balancer</span>
          </button>

          <button
            type="button"
            aria-label="Keyboard shortcuts"
            onClick={() => setShortcutsOpen(true)}
            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-line bg-surface text-xs text-fg-muted hover:text-fg transition-colors"
          >
            <Keyboard size={13} />
          </button>
        </div>
      </nav>

      {/* Load Balancer & Rate Limiter Diagnostics Modal */}
      {healthOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="API Load Balancer and Rate Limiter Diagnostics"
          className="fixed inset-0 z-50 flex items-center justify-center bg-fg/25 p-4"
        >
          <div className="w-full max-w-2xl bg-surface border border-line rounded-md shadow-sm overflow-hidden">
            <div className="px-4 py-3 border-b border-line flex items-center justify-between bg-surface-2">
              <div className="flex items-center gap-2">
                <Activity size={16} className="text-fg-muted" />
                <h2 className="text-sm font-semibold text-fg">
                  API Load Balancer &amp; Rate Limiter Telemetry
                </h2>
                {healthData && (
                  <Badge variant={healthData.status === 'ok' ? 'success' : 'warning'} dot>
                    {healthData.status.toUpperCase()}
                  </Badge>
                )}
              </div>
              <div className="flex items-center gap-2">
                <Button
                  variant="ghost"
                  loading={healthLoading}
                  leadingIcon={<RefreshCw size={13} />}
                  onClick={() => void refreshHealth()}
                >
                  Refresh
                </Button>
                <button
                  type="button"
                  onClick={() => setHealthOpen(false)}
                  aria-label="Close telemetry modal"
                  className="p-1 text-fg-subtle hover:text-fg rounded"
                >
                  <X size={16} />
                </button>
              </div>
            </div>

            <div className="p-4 space-y-4 text-xs max-h-[75vh] overflow-y-auto">
              {!healthData ? (
                <p className="text-fg-muted">Querying `/api/health`...</p>
              ) : (
                <>
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <h3 className="font-semibold text-fg">Overpass Upstream Mirrors</h3>
                      <span className="font-mono text-[11px] text-fg-subtle">
                        Strategy: {healthData.loadBalancer.strategy}
                      </span>
                    </div>
                    <table className="w-full border-collapse text-left font-mono">
                      <thead>
                        <tr className="border-b border-line text-fg-subtle font-sans">
                          <th className="py-1.5 pr-3">Host</th>
                          <th className="py-1.5 pr-3">Circuit</th>
                          <th className="py-1.5 pr-3">Weight</th>
                          <th className="py-1.5 pr-3">EWMA Latency</th>
                          <th className="py-1.5">Reqs / Fails</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line">
                        {healthData.loadBalancer.endpoints.map((ep) => (
                          <tr key={ep.url}>
                            <td className="py-1.5 pr-3 font-sans font-medium text-fg">
                              {ep.host}
                            </td>
                            <td className="py-1.5 pr-3">
                              <Badge
                                variant={
                                  ep.circuitState === 'closed'
                                    ? 'success'
                                    : ep.circuitState === 'half_open'
                                    ? 'warning'
                                    : 'danger'
                                }
                              >
                                {ep.circuitState}
                              </Badge>
                            </td>
                            <td className="py-1.5 pr-3">{ep.weight}</td>
                            <td className="py-1.5 pr-3">{ep.ewmaLatencyMs} ms</td>
                            <td className="py-1.5">
                              {ep.totalRequests} / {ep.totalFailures}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-line">
                    {(
                      [
                        { label: 'Geocoding Rate Limiter', stat: healthData.rateLimiters.geocode },
                        { label: 'Overpass Roads Rate Limiter', stat: healthData.rateLimiters.roads },
                      ] as const
                    ).map(({ label, stat }) => (
                      <div
                        key={stat.name}
                        className="p-3 rounded border border-line bg-surface-2 space-y-1 font-mono"
                      >
                        <div className="font-sans font-semibold text-fg">{label}</div>
                        <div>
                          Quota: {stat.maxRequests} req / {Math.round(stat.windowMs / 1000)}s window
                        </div>
                        <div className="text-fg-muted">
                          Allowed: {stat.totalAllowed} · Rejected (429): {stat.totalRejected}
                        </div>
                        <div className="text-fg-subtle">
                          Tracked Clients: {stat.activeTrackedClients}
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Keyboard Shortcuts Modal */}
      {shortcutsOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Keyboard shortcuts"
          className="fixed inset-0 z-50 flex items-center justify-center bg-fg/25 p-4"
        >
          <div className="w-full max-w-md bg-surface border border-line rounded-md shadow-sm overflow-hidden">
            <div className="px-4 py-3 border-b border-line flex items-center justify-between bg-surface-2">
              <span className="text-sm font-semibold text-fg">Simulator Keyboard Shortcuts</span>
              <button
                type="button"
                onClick={() => setShortcutsOpen(false)}
                aria-label="Close shortcuts dialog"
                className="p-1 text-fg-subtle hover:text-fg rounded"
              >
                <X size={16} />
              </button>
            </div>
            <div className="p-4 space-y-2 text-xs">
              {[
                ['Space', 'Play / Pause timeline replay'],
                ['ArrowRight / ArrowLeft', 'Step playback forward / backward'],
                ['R', 'Restart playback from step 0'],
                ['Escape', 'Cancel active worker search or close dialog'],
                ['Enter (Search box)', 'Submit city search to Nominatim'],
              ].map(([key, desc]) => (
                <div key={key} className="flex items-center justify-between py-1 border-b border-line last:border-0">
                  <kbd className="px-2 py-0.5 rounded bg-surface-2 border border-line font-mono text-[11px] font-semibold">
                    {key}
                  </kbd>
                  <span className="text-fg-muted">{desc}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
