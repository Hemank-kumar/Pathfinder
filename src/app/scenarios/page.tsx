'use client';

import React, { useMemo, useState, useSyncExternalStore } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowLeft,
  Download,
  RefreshCw,
  Shuffle,
  Sparkles,
  Upload,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  SegmentedControl,
  Select,
  Slider,
  Spinner,
} from '@/components/ui';
import { buildSyntheticRoadNetwork } from '@/domain/benchmark/benchmarkEngine';
import { pickDeterministicReachablePair } from '@/domain/comparison/comparisonEngine';
import {
  ScenarioOverlay,
  applyScheduledEventsUpToTime,
  compareFullVsIncrementalReplanning,
  createEmptyScenarioOverlay,
  generateRandomTrafficScenario,
  withClosedEdges,
  withEdgeCostMultipliers,
  withEdgeSpeedMultipliers,
  withReopenedEdges,
} from '@/domain/scenario/scenarioEngine';
import {
  exportScenarioJSON,
  parseAndValidateScenarioJSON,
} from '@/domain/scenario/scenarioSerializer';
import { MapBounds, TravelProfile } from '@/domain/types';
import { GraphCostMode } from '@/lib/algorithms/graphVersions';
import { BUNDLED_DATASETS } from '@/infrastructure/datasets/bundledDatasets';
import { RoadGraph, buildRoadGraph } from '@/lib/data/buildGraph';
import { SpatialIndex } from '@/lib/data/graphSnapping';
import { useSimStore } from '@/store/useSimStore';

const ScenarioMapCanvas = dynamic(() => import('@/components/ScenarioMapCanvas'), {
  ssr: false,
  loading: () => (
    <div className="h-80 lg:h-[420px] w-full flex items-center justify-center bg-surface border border-line rounded-md">
      <Spinner size={18} />
      <span className="ml-2 text-xs text-fg-muted">Loading scenario map...</span>
    </div>
  ),
});

const emptySubscribe = () => () => {};

export default function ScenariosPage() {
  const isClient = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );
  const storeGraph = useSimStore((s) => s.roadGraph);
  const storeBounds = useSimStore((s) => s.bounds);

  const [datasetId, setDatasetId] = useState<string>(
    storeGraph ? 'active' : BUNDLED_DATASETS[0].id
  );
  const [costMode, setCostMode] = useState<GraphCostMode>('fastest');
  const [profile, setProfile] = useState<TravelProfile>('driving');
  const [seed, setSeed] = useState(2026);
  const [closureRatioPct, setClosureRatioPct] = useState(4);
  const [congestionRatioPct, setCongestionRatioPct] = useState(20);
  const [simTimeSeconds, setSimTimeSeconds] = useState(0);
  const [clickAction, setClickAction] = useState<
    'close_edge' | 'reopen_edge' | 'congest_edge' | 'construction_edge'
  >('close_edge');
  const [selectedEdgeNote, setSelectedEdgeNote] = useState<string | null>(null);
  const [importText, setImportText] = useState('');
  const [showImport, setShowImport] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const { graph, bounds, spatialIndex, datasetLabel } = useMemo<{
    graph: RoadGraph;
    bounds: MapBounds;
    spatialIndex: SpatialIndex;
    datasetLabel: string;
  }>(() => {
    if (datasetId === 'active' && storeGraph && storeBounds) {
      return {
        graph: storeGraph,
        bounds: storeBounds,
        spatialIndex: new SpatialIndex(storeGraph),
        datasetLabel: 'Active Simulator Region',
      };
    }
    if (datasetId === 'synthetic_medium') {
      const { ways, name } = buildSyntheticRoadNetwork(20, 20, 303);
      const g = buildRoadGraph(ways);
      return { graph: g, bounds: g.bounds, spatialIndex: new SpatialIndex(g), datasetLabel: name };
    }
    const bundled =
      BUNDLED_DATASETS.find((d) => d.id === datasetId) ?? BUNDLED_DATASETS[0];
    const g = buildRoadGraph(bundled.roads, bundled.turnRestrictions);
    return {
      graph: g,
      bounds: bundled.bounds,
      spatialIndex: new SpatialIndex(g),
      datasetLabel: bundled.name,
    };
  }, [datasetId, storeGraph, storeBounds]);

  const endpoints = useMemo(
    () => pickDeterministicReachablePair(graph, profile, seed),
    [graph, profile, seed]
  );

  const [baseOverlay, setBaseOverlay] = useState<ScenarioOverlay>(() =>
    createEmptyScenarioOverlay('baseline', 'Custom Dynamic Scenario', seed)
  );

  // Evaluate scheduled events at simTimeSeconds cleanly without mutating baseOverlay
  const effectiveOverlay = useMemo(
    () => applyScheduledEventsUpToTime(baseOverlay, simTimeSeconds),
    [baseOverlay, simTimeSeconds]
  );

  const replanningComparison = useMemo(() => {
    if (!endpoints) return null;
    const empty = createEmptyScenarioOverlay('empty', 'Unmodified Base Graph', seed);
    return compareFullVsIncrementalReplanning(
      graph,
      endpoints.startNode,
      endpoints.endNode,
      empty,
      effectiveOverlay,
      costMode,
      profile,
      'compact'
    );
  }, [graph, endpoints, effectiveOverlay, costMode, profile, seed]);

  const handleGenerateSeededScenario = () => {
    const generated = generateRandomTrafficScenario(graph, seed, {
      closureRatio: closureRatioPct / 100,
      congestionRatio: congestionRatioPct / 100,
      constructionRatio: 0.05,
      includeScheduledEvents: true,
    });
    setBaseOverlay(generated);
    setErrorMsg(null);
  };

  const handleResetOverlay = () => {
    setBaseOverlay(createEmptyScenarioOverlay('baseline', 'Unmodified Base Graph', seed));
    setSimTimeSeconds(0);
    setSelectedEdgeNote(null);
  };

  const handleMapClick = (lat: number, lng: number) => {
    const edgeSnap = spatialIndex.snapToEdge(lat, lng, profile);
    if (!edgeSnap) return;
    const eid = edgeSnap.edgeId;
    const roadName = graph.edgeNames[eid] || `Edge #${eid}`;

    if (clickAction === 'close_edge') {
      setBaseOverlay((prev) => withClosedEdges(prev, [eid]));
      setSelectedEdgeNote(`Closed "${roadName}" (edge #${eid})`);
    } else if (clickAction === 'reopen_edge') {
      setBaseOverlay((prev) => withReopenedEdges(prev, [eid]));
      setSelectedEdgeNote(`Reopened "${roadName}" (edge #${eid})`);
    } else if (clickAction === 'congest_edge') {
      setBaseOverlay((prev) => withEdgeSpeedMultipliers(prev, [{ edgeId: eid, multiplier: 0.3 }]));
      setSelectedEdgeNote(`Applied 0.3x simulated speed to "${roadName}" (#${eid})`);
    } else {
      setBaseOverlay((prev) =>
        withEdgeCostMultipliers(
          withEdgeSpeedMultipliers(prev, [{ edgeId: eid, multiplier: 0.5 }]),
          [{ edgeId: eid, multiplier: 2.0 }]
        )
      );
      setSelectedEdgeNote(`Marked construction zone (0.5x speed, 2.0x penalty) on "${roadName}"`);
    }
  };

  const handleExport = () => {
    const json = exportScenarioJSON(baseOverlay);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `pathfinder-scenario-${baseOverlay.seed}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImport = () => {
    const parsed = parseAndValidateScenarioJSON(importText, graph.edgeCount);
    if (!parsed.ok) {
      setErrorMsg(parsed.error);
      return;
    }
    setBaseOverlay(parsed.overlay);
    setShowImport(false);
    setImportText('');
    setErrorMsg(null);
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
          <h1 className="text-base font-semibold text-fg">Dynamic Traffic & Scenario Studio</h1>
          <Badge variant="warning" className="hidden sm:inline-flex text-[10px]">
            Simulated Traffic Only (Not Live)
          </Badge>
        </div>

        <div className="flex items-center gap-2 text-xs">
          <Link
            href="/compare"
            className="px-2.5 py-1 rounded border border-line bg-surface-2 hover:text-primary transition-colors"
          >
            Compare Lab
          </Link>
        </div>
      </header>

      <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden">
        <aside className="w-full lg:w-80 bg-surface border-b lg:border-b-0 lg:border-r border-line p-4 space-y-4 overflow-y-auto shrink-0">
          <Card title="1. Network & Profile" description="Immutable base graph">
            <div className="space-y-3">
              <Select
                label="Road network"
                value={datasetId}
                onChange={(e) => setDatasetId(e.target.value)}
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

              <SegmentedControl<GraphCostMode>
                size="sm"
                value={costMode}
                onChange={setCostMode}
                options={[
                  { value: 'fastest', label: 'Min Travel Time' },
                  { value: 'shortest', label: 'Shortest Dist' },
                ]}
              />

              <Button
                variant="secondary"
                fullWidth
                leadingIcon={<Shuffle size={14} />}
                onClick={() => setSeed((s) => s + 1)}
              >
                Rotate endpoints (Seed #{seed})
              </Button>
            </div>
          </Card>

          <Card title="2. Map Edge Tool" description="Click any road on map to edit overlay">
            <div className="space-y-2.5 text-xs">
              <div className="grid grid-cols-2 gap-1.5">
                {(
                  [
                    { id: 'close_edge', label: 'Close Road' },
                    { id: 'reopen_edge', label: 'Reopen Road' },
                    { id: 'congest_edge', label: 'Congestion 0.3x' },
                    { id: 'construction_edge', label: 'Construction Zone' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setClickAction(item.id)}
                    className={`px-2 py-1.5 rounded border text-left transition-colors ${
                      clickAction === item.id
                        ? 'border-primary bg-primary/10 text-primary font-semibold'
                        : 'border-line bg-surface-2 text-fg-muted hover:text-fg'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
              {selectedEdgeNote && (
                <div className="p-2 rounded bg-surface-2 border border-line text-[11px] font-mono">
                  {selectedEdgeNote}
                </div>
              )}
            </div>
          </Card>

          <Card title="3. Seeded Scenario Generator">
            <div className="space-y-3">
              <Slider
                label="Closure ratio"
                unit="%"
                min={0}
                max={25}
                value={closureRatioPct}
                onChange={setClosureRatioPct}
              />
              <Slider
                label="Congestion ratio"
                unit="%"
                min={0}
                max={60}
                value={congestionRatioPct}
                onChange={setCongestionRatioPct}
              />
              <Slider
                label="Scheduled clock (atSeconds)"
                unit="s"
                min={0}
                max={240}
                step={10}
                value={simTimeSeconds}
                onChange={setSimTimeSeconds}
              />

              <div className="grid grid-cols-2 gap-2">
                <Button
                  variant="primary"
                  leadingIcon={<Sparkles size={14} />}
                  onClick={handleGenerateSeededScenario}
                >
                  Generate
                </Button>
                <Button
                  variant="secondary"
                  leadingIcon={<RefreshCw size={14} />}
                  onClick={handleResetOverlay}
                >
                  Reset
                </Button>
              </div>

              <div className="grid grid-cols-2 gap-2 pt-1 border-t border-line">
                <Button
                  variant="secondary"
                  leadingIcon={<Download size={14} />}
                  onClick={handleExport}
                >
                  Export
                </Button>
                <Button
                  variant="secondary"
                  leadingIcon={<Upload size={14} />}
                  onClick={() => setShowImport((v) => !v)}
                >
                  Import
                </Button>
              </div>

              {showImport && (
                <div className="space-y-2">
                  <textarea
                    rows={4}
                    placeholder="Paste scenario JSON..."
                    value={importText}
                    onChange={(e) => setImportText(e.target.value)}
                    className="w-full p-2 text-[11px] font-mono rounded border border-line bg-surface-2"
                  />
                  <Button variant="primary" fullWidth onClick={handleImport}>
                    Validate & Load Scenario
                  </Button>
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
          <div className="rounded-md border border-warning/35 bg-warning-bg px-3.5 py-2 text-xs text-warning flex items-center gap-2">
            <AlertTriangle size={15} className="shrink-0" />
            <span>
              <strong>Simulated Data Notice ({datasetLabel}):</strong> All congestion multipliers,
              road closures, and construction zones are deterministic client-side simulation
              overlays (`isSimulated: true`) applied without mutating the cached base graph.
            </span>
          </div>

          {endpoints && (
            <ScenarioMapCanvas
              graph={graph}
              bounds={bounds}
              overlay={effectiveOverlay}
              originalRoute={replanningComparison?.originalRoute ?? null}
              updatedRoute={replanningComparison?.updatedRoute ?? null}
              startNode={endpoints.startNode}
              endNode={endpoints.endNode}
              onMapClick={handleMapClick}
            />
          )}

          {/* Legend & Impact Summary */}
          {replanningComparison && (
            <>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                <div className="p-3 bg-surface border border-line rounded-md">
                  <span className="text-fg-subtle">Closed / Slowed Edges</span>
                  <div className="text-base font-mono font-semibold text-fg mt-0.5">
                    {effectiveOverlay.closedEdges.size} closed ·{' '}
                    {effectiveOverlay.edgeSpeedMultipliers.size} slowed
                  </div>
                </div>
                <div className="p-3 bg-surface border border-line rounded-md">
                  <span className="text-fg-subtle">Changed Edges Applied</span>
                  <div className="text-base font-mono font-semibold text-fg mt-0.5">
                    {replanningComparison.changedEdgeIds.length}
                  </div>
                </div>
                <div className="p-3 bg-surface border border-line rounded-md">
                  <span className="text-fg-subtle">Detour Delta Distance</span>
                  <div className="text-base font-mono font-semibold text-fg mt-0.5">
                    {replanningComparison.additionalDistanceMeters >= 0 ? '+' : ''}
                    {Math.round(replanningComparison.additionalDistanceMeters)} m
                  </div>
                </div>
                <div className="p-3 bg-surface border border-line rounded-md">
                  <span className="text-fg-subtle">Simulated Delay</span>
                  <div className="text-base font-mono font-semibold text-fg mt-0.5">
                    {replanningComparison.estimatedDelaySeconds >= 0 ? '+' : ''}
                    {replanningComparison.estimatedDelaySeconds.toFixed(1)} s
                  </div>
                </div>
              </div>

              <Card
                title="Full Recompute vs Incremental Replanning Comparison"
                description="Compares fresh Dijkstra recomputation against stateful LPA* and D* Lite edge repair"
              >
                <div className="overflow-x-auto">
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-line text-left text-fg-subtle">
                        <th className="py-2 pr-3 font-medium">Method</th>
                        <th className="py-2 pr-3 font-medium">Found</th>
                        <th className="py-2 pr-3 font-medium">Replan Latency</th>
                        <th className="py-2 pr-3 font-medium">Visited / Expanded</th>
                        <th className="py-2 pr-3 font-medium">Distance</th>
                        <th className="py-2 font-medium">Baseline Dist</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line font-mono">
                      <tr>
                        <td className="py-2 pr-3 font-sans font-medium text-fg">
                          Full Dijkstra Recompute
                        </td>
                        <td className="py-2 pr-3">
                          {replanningComparison.fullRecompute.run.found ? 'Yes' : 'Blocked'}
                        </td>
                        <td className="py-2 pr-3">
                          {isClient
                            ? `${replanningComparison.fullRecompute.runtimeMs.toFixed(3)} ms`
                            : '—'}
                        </td>
                        <td className="py-2 pr-3">
                          {replanningComparison.fullRecompute.visitedNodes.toLocaleString()}
                        </td>
                        <td className="py-2 pr-3">
                          {replanningComparison.fullRecompute.run.found
                            ? `${Math.round(replanningComparison.fullRecompute.run.distanceMeters)} m`
                            : '—'}
                        </td>
                        <td className="py-2">
                          {replanningComparison.originalRoute.found
                            ? `${Math.round(replanningComparison.originalRoute.distanceMeters)} m`
                            : '—'}
                        </td>
                      </tr>
                      <tr>
                        <td className="py-2 pr-3 font-sans font-medium text-fg">
                          LPA* (Incremental Forward)
                        </td>
                        <td className="py-2 pr-3">
                          {replanningComparison.lpaStar.run.found ? 'Yes' : 'Blocked'}
                        </td>
                        <td className="py-2 pr-3">
                          {isClient
                            ? `${replanningComparison.lpaStar.runtimeMs.toFixed(3)} ms`
                            : '—'}
                        </td>
                        <td className="py-2 pr-3">
                          {replanningComparison.lpaStar.expandedNodes.toLocaleString()}
                        </td>
                        <td className="py-2 pr-3">
                          {replanningComparison.lpaStar.run.found
                            ? `${Math.round(replanningComparison.lpaStar.run.distanceMeters)} m`
                            : '—'}
                        </td>
                        <td className="py-2">—</td>
                      </tr>
                      <tr>
                        <td className="py-2 pr-3 font-sans font-medium text-fg">
                          D* Lite (Incremental Backward)
                        </td>
                        <td className="py-2 pr-3">
                          {replanningComparison.dStarLite.run.found ? 'Yes' : 'Blocked'}
                        </td>
                        <td className="py-2 pr-3">
                          {isClient
                            ? `${replanningComparison.dStarLite.runtimeMs.toFixed(3)} ms`
                            : '—'}
                        </td>
                        <td className="py-2 pr-3">
                          {replanningComparison.dStarLite.expandedNodes.toLocaleString()}
                        </td>
                        <td className="py-2 pr-3">
                          {replanningComparison.dStarLite.run.found
                            ? `${Math.round(replanningComparison.dStarLite.run.distanceMeters)} m`
                            : '—'}
                        </td>
                        <td className="py-2">—</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </Card>
            </>
          )}
        </main>
      </div>
    </div>
  );
}
