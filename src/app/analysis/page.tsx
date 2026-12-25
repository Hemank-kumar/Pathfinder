'use client';

import React, { useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import {
  ArrowLeft,
  Compass,
  GitBranch,
  MapPin,
  Network,
  Play,
  Route,
  Shuffle,
  Trash2,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  SegmentedControl,
  Select,
  Spinner,
  Toggle,
} from '@/components/ui';
import { AnalysisModeTab } from '@/components/AnalysisMapCanvas';
import {
  AlternativeRoutesResult,
  IsochroneResult,
  MAX_EXACT_TSP_STOPS,
  MAX_HEURISTIC_TSP_STOPS,
  MAX_WAYPOINTS,
  MultiWaypointRouteResult,
  TspExperimentResult,
  TspMethod,
  computeNetworkStatistics,
} from '@/domain/analysis/geospatialAnalysis';
import { buildSyntheticRoadNetwork } from '@/domain/benchmark/benchmarkEngine';
import { mulberry32 } from '@/domain/scenario/scenarioEngine';
import { MapBounds, TravelProfile } from '@/domain/types';
import { GraphCostMode } from '@/lib/algorithms/graphVersions';
import { BUNDLED_DATASETS } from '@/infrastructure/datasets/bundledDatasets';
import {
  WorkerCancelledError,
  computeWorkerClient,
} from '@/infrastructure/workers/workerClient';
import { RoadGraph, buildRoadGraph, isEdgeAllowedForProfile } from '@/lib/data/buildGraph';
import { SpatialIndex } from '@/lib/data/graphSnapping';
import { useSimStore } from '@/store/useSimStore';

const AnalysisMapCanvas = dynamic(() => import('@/components/AnalysisMapCanvas'), {
  ssr: false,
  loading: () => (
    <div className="h-80 lg:h-[420px] w-full flex items-center justify-center bg-surface border border-line rounded-md">
      <Spinner size={18} />
      <span className="ml-2 text-xs text-fg-muted">Loading geospatial analysis map...</span>
    </div>
  ),
});

function pickSeededStops(
  graph: RoadGraph,
  profile: TravelProfile,
  count: number,
  seed: number
): number[] {
  const candidates: number[] = [];
  const lcc = graph.largestComponentId ?? 0;
  const hasComp = graph.componentIds.length === graph.nodeCount;
  const hasFlags = graph.edgeFlags.length === graph.edgeCount;

  for (let u = 0; u < graph.nodeCount; u++) {
    if (hasComp && graph.componentIds[u] !== lcc) continue;
    const s = graph.offsets[u];
    const e = graph.offsets[u + 1];
    for (let i = s; i < e; i++) {
      if (!hasFlags || isEdgeAllowedForProfile(graph.edgeFlags[graph.edgeIds[i]], profile)) {
        candidates.push(u);
        break;
      }
    }
  }
  if (candidates.length === 0) return [];

  const rand = mulberry32(seed);
  const picked: number[] = [];
  const used = new Set<number>();
  let tries = 0;
  while (picked.length < count && picked.length < candidates.length && tries < 200) {
    tries++;
    const c = candidates[Math.floor(rand() * candidates.length)];
    if (!used.has(c)) {
      used.add(c);
      picked.push(c);
    }
  }
  return picked;
}

export default function AnalysisPage() {
  const storeGraph = useSimStore((s) => s.roadGraph);
  const storeBounds = useSimStore((s) => s.bounds);
  const storeGraphId = useSimStore((s) => s.activeGraphId);

  const [datasetId, setDatasetId] = useState<string>(
    storeGraph ? 'active' : BUNDLED_DATASETS[0].id
  );
  const [tab, setTab] = useState<AnalysisModeTab>('isochrone');
  const [profile, setProfile] = useState<TravelProfile>('driving');
  const [costMode, setCostMode] = useState<GraphCostMode>('fastest');
  const [isoMetric, setIsoMetric] = useState<'time' | 'distance'>('time');
  const [tspMethod, setTspMethod] = useState<TspMethod>('held_karp');
  const [roundTrip, setRoundTrip] = useState(true);
  const [useAlternatives, setUseAlternatives] = useState(false);
  const [seed, setSeed] = useState(314);

  const [customStops, setCustomStops] = useState<{
    graph: RoadGraph;
    nodes: number[];
  } | null>(null);

  const [computing, setComputing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isochrone, setIsochrone] = useState<IsochroneResult | null>(null);
  const [multiWaypoint, setMultiWaypoint] = useState<MultiWaypointRouteResult | null>(null);
  const [alternatives, setAlternatives] = useState<AlternativeRoutesResult | null>(null);
  const [tspResult, setTspResult] = useState<TspExperimentResult | null>(null);
  const activeReqRef = useRef<string | null>(null);

  const { graph, bounds, spatialIndex, graphKey, datasetLabel } = useMemo<{
    graph: RoadGraph;
    bounds: MapBounds;
    spatialIndex: SpatialIndex;
    graphKey: string;
    datasetLabel: string;
  }>(() => {
    if (datasetId === 'active' && storeGraph && storeBounds) {
      return {
        graph: storeGraph,
        bounds: storeBounds,
        spatialIndex: new SpatialIndex(storeGraph),
        graphKey: storeGraphId || 'active-analysis',
        datasetLabel: 'Active Simulator Region',
      };
    }
    if (datasetId === 'synthetic_medium') {
      const { ways, name } = buildSyntheticRoadNetwork(20, 20, 707);
      const g = buildRoadGraph(ways);
      return {
        graph: g,
        bounds: g.bounds,
        spatialIndex: new SpatialIndex(g),
        graphKey: 'synthetic-20x20',
        datasetLabel: name,
      };
    }
    const bundled =
      BUNDLED_DATASETS.find((d) => d.id === datasetId) ?? BUNDLED_DATASETS[0];
    const g = buildRoadGraph(bundled.roads, bundled.turnRestrictions);
    return {
      graph: g,
      bounds: bundled.bounds,
      spatialIndex: new SpatialIndex(g),
      graphKey: `bundled-${bundled.id}`,
      datasetLabel: bundled.name,
    };
  }, [datasetId, storeGraph, storeBounds, storeGraphId]);

  const netStats = useMemo(() => computeNetworkStatistics(graph), [graph]);

  const stops = useMemo(() => {
    if (customStops && customStops.graph === graph && customStops.nodes.length > 0) {
      return customStops.nodes;
    }
    const targetCount = tab === 'tsp' ? 5 : tab === 'waypoints' ? 3 : 1;
    return pickSeededStops(graph, profile, targetCount, seed);
  }, [customStops, graph, tab, profile, seed]);

  const handleRunActiveAnalysis = async () => {
    setComputing(true);
    setErrorMsg(null);
    try {
      if (tab === 'isochrone') {
        const origin = stops[0];
        if (origin === undefined) throw new Error('No navigable origin node found.');
        const cutoffs = isoMetric === 'time' ? [60, 180, 300] : [300, 700, 1200];
        const res = await computeWorkerClient.runAnalysis(
          graphKey,
          graph,
          { kind: 'isochrone', originNode: origin, cutoffs, metric: isoMetric, profile },
          (id) => {
            activeReqRef.current = id;
          }
        );
        if (res.kind === 'isochrone') setIsochrone(res.result);
      } else if (tab === 'waypoints') {
        if (stops.length < 2) {
          throw new Error('Select at least 2 stops on the map or pick seeded stops.');
        }
        if (useAlternatives) {
          const res = await computeWorkerClient.runAnalysis(
            graphKey,
            graph,
            {
              kind: 'alternatives',
              startNode: stops[0],
              endNode: stops[stops.length - 1],
              k: 3,
              mode: costMode,
              profile,
            },
            (id) => {
              activeReqRef.current = id;
            }
          );
          if (res.kind === 'alternatives') {
            setAlternatives(res.result);
            setMultiWaypoint(null);
          }
        } else {
          const res = await computeWorkerClient.runAnalysis(
            graphKey,
            graph,
            { kind: 'multi_waypoint', stops, mode: costMode, profile },
            (id) => {
              activeReqRef.current = id;
            }
          );
          if (res.kind === 'multi_waypoint') {
            setMultiWaypoint(res.result);
            setAlternatives(null);
          }
        }
      } else if (tab === 'tsp') {
        const res = await computeWorkerClient.runAnalysis(
          graphKey,
          graph,
          {
            kind: 'tsp',
            stops,
            method: tspMethod,
            roundTrip,
            mode: costMode,
            profile,
          },
          (id) => {
            activeReqRef.current = id;
          }
        );
        if (res.kind === 'tsp') setTspResult(res.result);
      }
    } catch (err: unknown) {
      if (!(err instanceof WorkerCancelledError)) {
        setErrorMsg(err instanceof Error ? err.message : 'Analysis failed.');
      }
    } finally {
      activeReqRef.current = null;
      setComputing(false);
    }
  };

  const handleMapClick = (lat: number, lng: number) => {
    const snap = spatialIndex.snap(lat, lng, profile);
    if (!snap) return;

    const maxAllowed =
      tab === 'isochrone'
        ? 1
        : tab === 'tsp'
        ? tspMethod === 'held_karp'
          ? MAX_EXACT_TSP_STOPS
          : MAX_HEURISTIC_TSP_STOPS
        : MAX_WAYPOINTS + 2;

    if (tab === 'isochrone') {
      setCustomStops({ graph, nodes: [snap.nodeId] });
      return;
    }

    setCustomStops((prev) => {
      const existing = prev && prev.graph === graph ? prev.nodes : stops;
      if (existing.includes(snap.nodeId)) return { graph, nodes: existing };
      const next = [...existing, snap.nodeId].slice(-maxAllowed);
      return { graph, nodes: next };
    });
  };

  return (
    <div className="h-screen w-screen bg-bg text-fg flex flex-col overflow-hidden">
      <header className="h-12 w-full bg-surface border-b border-line px-4 flex items-center justify-between gap-4 shrink-0 z-20">
        <div className="flex items-center gap-3">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-xs text-fg-muted hover:text-fg transition-colors"
          >
            <ArrowLeft size={16} />
            <span>Simulator</span>
          </Link>
          <span className="text-line-strong">|</span>
          <h1 className="text-base font-semibold text-fg">Geospatial Analysis & Optimization</h1>
          <Badge variant="neutral" className="hidden sm:inline-flex font-mono text-[10px]">
            {datasetLabel} · {netStats.componentCount} component(s)
          </Badge>
        </div>

        <div className="flex items-center gap-2 text-xs">
          <Link
            href="/scenarios"
            className="px-2.5 py-1 rounded border border-line bg-surface-2 hover:text-primary transition-colors"
          >
            Scenarios
          </Link>
        </div>
      </header>

      <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden">
        <aside className="w-full lg:w-80 bg-surface border-b lg:border-b-0 lg:border-r border-line p-4 space-y-4 overflow-y-auto shrink-0">
          <Card title="1. Analysis Mode">
            <div className="grid grid-cols-2 gap-1.5 text-xs">
              {(
                [
                  { id: 'isochrone', label: 'Isochrones', icon: Compass },
                  { id: 'components', label: 'Network Stats', icon: Network },
                  { id: 'waypoints', label: 'Waypoints & Alt', icon: Route },
                  { id: 'tsp', label: 'TSP Delivery', icon: GitBranch },
                ] as const
              ).map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    setTab(id);
                    setErrorMsg(null);
                  }}
                  className={`flex items-center gap-1.5 px-2.5 py-2 rounded border text-left transition-colors ${
                    tab === id
                      ? 'border-primary bg-primary/10 text-primary font-semibold'
                      : 'border-line bg-surface-2 text-fg-muted hover:text-fg'
                  }`}
                >
                  <Icon size={14} />
                  <span>{label}</span>
                </button>
              ))}
            </div>
          </Card>

          <Card title="2. Network & Parameters">
            <div className="space-y-3">
              <Select
                label="Road network"
                value={datasetId}
                onChange={(e) => {
                  setDatasetId(e.target.value);
                  setCustomStops(null);
                  setIsochrone(null);
                  setMultiWaypoint(null);
                  setAlternatives(null);
                  setTspResult(null);
                }}
                options={[
                  ...(storeGraph
                    ? [{ value: 'active', label: 'Active Simulator Region' }]
                    : []),
                  ...BUNDLED_DATASETS.map((d) => ({ value: d.id, label: d.name })),
                  { value: 'synthetic_medium', label: 'Synthetic Street Grid (20×20)' },
                ]}
              />

              <SegmentedControl<TravelProfile>
                size="sm"
                value={profile}
                onChange={setProfile}
                options={[
                  { value: 'driving', label: 'Drive' },
                  { value: 'cycling', label: 'Bike' },
                  { value: 'walking', label: 'Walk' },
                ]}
              />

              {tab === 'isochrone' && (
                <SegmentedControl<'time' | 'distance'>
                  size="sm"
                  value={isoMetric}
                  onChange={setIsoMetric}
                  options={[
                    { value: 'time', label: '1 / 3 / 5 min' },
                    { value: 'distance', label: '300 / 700 / 1200 m' },
                  ]}
                />
              )}

              {(tab === 'waypoints' || tab === 'tsp') && (
                <SegmentedControl<GraphCostMode>
                  size="sm"
                  value={costMode}
                  onChange={setCostMode}
                  options={[
                    { value: 'fastest', label: 'Fastest Time' },
                    { value: 'shortest', label: 'Shortest Dist' },
                  ]}
                />
              )}

              {tab === 'waypoints' && (
                <Toggle
                  label="Alternative routes (Yen K=3)"
                  description="Compare top-3 loopless routes between first & last stop"
                  checked={useAlternatives}
                  onChange={setUseAlternatives}
                />
              )}

              {tab === 'tsp' && (
                <div className="space-y-2.5 pt-1 border-t border-line">
                  <Select
                    label="TSP solver algorithm"
                    value={tspMethod}
                    onChange={(e) => setTspMethod(e.target.value as TspMethod)}
                    options={[
                      {
                        value: 'held_karp',
                        label: `Exact Held-Karp DP (N <= ${MAX_EXACT_TSP_STOPS})`,
                      },
                      {
                        value: 'nearest_neighbor_2opt',
                        label: `Heuristic NN + 2-Opt (N <= ${MAX_HEURISTIC_TSP_STOPS})`,
                      },
                    ]}
                  />
                  <Toggle
                    label="Return to depot (closed tour)"
                    checked={roundTrip}
                    onChange={setRoundTrip}
                  />
                </div>
              )}

              {tab !== 'components' && (
                <div className="space-y-2 pt-1 border-t border-line">
                  <div className="flex items-center justify-between text-xs text-fg-muted">
                    <span className="inline-flex items-center gap-1">
                      <MapPin size={12} /> {stops.length} stop(s) selected
                    </span>
                    <button
                      type="button"
                      onClick={() => setCustomStops({ graph, nodes: [] })}
                      className="inline-flex items-center gap-1 text-danger hover:underline"
                    >
                      <Trash2 size={12} /> Clear
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <Button
                      variant="secondary"
                      leadingIcon={<Shuffle size={14} />}
                      onClick={() => {
                        setCustomStops(null);
                        setSeed((s) => s + 1);
                      }}
                    >
                      Auto Stops
                    </Button>
                    <Button
                      variant="primary"
                      loading={computing}
                      leadingIcon={<Play size={14} />}
                      onClick={handleRunActiveAnalysis}
                    >
                      Run Analysis
                    </Button>
                  </div>
                </div>
              )}

              {errorMsg && (
                <p className="text-xs text-danger bg-danger-bg border border-danger/30 rounded p-2">
                  {errorMsg}
                </p>
              )}
            </div>
          </Card>
        </aside>

        <main className="flex-1 p-4 space-y-4 overflow-y-auto">
          <AnalysisMapCanvas
            graph={graph}
            bounds={bounds}
            tab={tab}
            stops={stops}
            isochrone={isochrone}
            multiWaypoint={multiWaypoint}
            alternatives={alternatives}
            tspResult={tspResult}
            onMapClick={handleMapClick}
          />

          {/* Mode-specific analytic outputs */}
          {tab === 'isochrone' && isochrone && (
            <Card
              title="Isochrone Reachability Summary"
              description={`Origin node #${isochrone.originNode} (${isochrone.profile}) · computed in ${isochrone.runtimeMs.toFixed(2)} ms`}
            >
              <div className="grid grid-cols-3 gap-3 text-xs">
                {isochrone.cutoffs.map((cutoff, idx) => (
                  <div
                    key={cutoff}
                    className="p-3 rounded border border-line bg-surface-2 space-y-1"
                  >
                    <div className="font-semibold text-fg">
                      {isochrone.metric === 'time'
                        ? `<= ${Math.round(cutoff / 60)} min (${cutoff}s)`
                        : `<= ${cutoff} m`}
                    </div>
                    <div className="text-lg font-mono font-semibold text-fg">
                      {isochrone.reachableCountsByBucket[idx].toLocaleString()} nodes
                    </div>
                    <div className="text-fg-subtle font-mono">
                      {isochrone.coveragePercentByBucket[idx]}% network coverage
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          )}

          {tab === 'components' && (
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
              <Card
                title="Road Network Topology & Components"
                description="Red dashed segments indicate isolated sub-components disconnected from LCC"
              >
                <div className="grid grid-cols-2 gap-2.5 text-xs font-mono">
                  <div className="p-2.5 rounded border border-line bg-surface-2">
                    <span className="font-sans text-fg-subtle block">Nodes / Directed Edges</span>
                    <span className="text-base font-semibold">
                      {netStats.nodeCount.toLocaleString()} / {netStats.edgeCount.toLocaleString()}
                    </span>
                  </div>
                  <div className="p-2.5 rounded border border-line bg-surface-2">
                    <span className="font-sans text-fg-subtle block">Connected Components</span>
                    <span className="text-base font-semibold">
                      {netStats.componentCount} ({netStats.largestComponentSharePercent}% in LCC)
                    </span>
                  </div>
                  <div className="p-2.5 rounded border border-line bg-surface-2">
                    <span className="font-sans text-fg-subtle block">Total Street Length</span>
                    <span className="text-base font-semibold">{netStats.totalLengthKm} km</span>
                  </div>
                  <div className="p-2.5 rounded border border-line bg-surface-2">
                    <span className="font-sans text-fg-subtle block">One-Way / Turn Rules</span>
                    <span className="text-base font-semibold">
                      {netStats.oneWayEdgeCount} / {netStats.turnRestrictionCount}
                    </span>
                  </div>
                </div>
              </Card>

              <Card title="Highway Classification Breakdown">
                <div className="max-h-56 overflow-y-auto">
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-line text-left text-fg-subtle">
                        <th className="py-1.5 pr-3">Class</th>
                        <th className="py-1.5 pr-3">Edges</th>
                        <th className="py-1.5">Total Length</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line font-mono">
                      {netStats.highwayBreakdown.map((h) => (
                        <tr key={h.highway}>
                          <td className="py-1.5 pr-3 font-sans capitalize">{h.highway}</td>
                          <td className="py-1.5 pr-3">{h.edgeCount}</td>
                          <td className="py-1.5">{h.totalLengthKm} km</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
            </div>
          )}

          {tab === 'waypoints' && (multiWaypoint || alternatives) && (
            <Card
              title={
                alternatives
                  ? "Alternative Routes (Yen's K-Shortest Loopless)"
                  : 'Multi-Waypoint Route Legs'
              }
            >
              {alternatives ? (
                <table className="w-full text-xs border-collapse font-mono">
                  <thead>
                    <tr className="border-b border-line text-left text-fg-subtle font-sans">
                      <th className="py-1.5 pr-3">Route</th>
                      <th className="py-1.5 pr-3">Distance</th>
                      <th className="py-1.5 pr-3">Est. Time</th>
                      <th className="py-1.5">Overlap vs #1</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {alternatives.routes.map((r) => (
                      <tr key={r.index}>
                        <td className="py-1.5 pr-3 font-sans font-medium">
                          Alternative #{r.index + 1}
                        </td>
                        <td className="py-1.5 pr-3">{Math.round(r.distanceMeters)} m</td>
                        <td className="py-1.5 pr-3">{Math.round(r.travelTimeSeconds)} s</td>
                        <td className="py-1.5">{r.overlapPercentWithPrimary}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                multiWaypoint && (
                  <div className="space-y-2 text-xs">
                    <div className="font-mono font-semibold">
                      Total: {Math.round(multiWaypoint.totalDistanceMeters)} m ·{' '}
                      {Math.round(multiWaypoint.totalTravelTimeSeconds)} s across{' '}
                      {multiWaypoint.legs.length} leg(s)
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 font-mono">
                      {multiWaypoint.legs.map((leg, idx) => (
                        <div
                          key={idx}
                          className="p-2 rounded border border-line bg-surface-2"
                        >
                          Leg {idx + 1}: #{leg.fromNode} → #{leg.toNode} (
                          {Math.round(leg.distanceMeters)}m / {Math.round(leg.travelTimeSeconds)}s)
                        </div>
                      ))}
                    </div>
                  </div>
                )
              )}
            </Card>
          )}

          {tab === 'tsp' && tspResult && (
            <div className="space-y-4">
              <Card
                title="TSP / Delivery Optimization Result"
                action={
                  <Badge variant={tspResult.isExact ? 'success' : 'warning'}>
                    {tspResult.isExact ? 'Exact Algorithm' : 'Heuristic Approximation'}
                  </Badge>
                }
              >
                <div className="space-y-2 text-xs">
                  <p className="text-fg-muted">{tspResult.guaranteeLabel}</p>
                  <div className="font-mono font-semibold text-fg">
                    {tspResult.found
                      ? `Tour: ${(tspResult.totalDistanceMeters / 1000).toFixed(2)} km · ${Math.round(
                          tspResult.totalTravelTimeSeconds
                        )} s · Solve time: ${tspResult.runtimeMs.toFixed(2)} ms`
                      : 'No connected tour exists among selected stops.'}
                  </div>
                  {tspResult.found && (
                    <div className="font-mono text-[11px] bg-surface-2 border border-line rounded p-2">
                      Stop order: {tspResult.orderedStops.map((n) => `#${n}`).join(' → ')}
                    </div>
                  )}
                </div>
              </Card>

              <Card title="Origin-Destination Distance & Travel-Time Matrix">
                <div className="overflow-x-auto">
                  <table className="w-full text-[11px] font-mono border-collapse">
                    <thead>
                      <tr className="border-b border-line text-left text-fg-subtle">
                        <th className="py-1 pr-2">From \ To</th>
                        {tspResult.matrix.nodes.map((nid, idx) => (
                          <th key={nid} className="py-1 pr-2">
                            {idx === 0 ? `D(#${nid})` : `${idx}(#${nid})`}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {tspResult.matrix.nodes.map((rowNode, r) => (
                        <tr key={rowNode}>
                          <td className="py-1 pr-2 font-semibold">
                            {r === 0 ? `D(#${rowNode})` : `${r}(#${rowNode})`}
                          </td>
                          {tspResult.matrix.nodes.map((_, c) => (
                            <td key={c} className="py-1 pr-2">
                              {tspResult.matrix.reachable[r][c]
                                ? `${Math.round(tspResult.matrix.distanceMeters[r][c])}m/${Math.round(
                                    tspResult.matrix.travelTimeSeconds[r][c]
                                  )}s`
                                : '∞'}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
