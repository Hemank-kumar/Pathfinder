'use client';

import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Flame,
  Pause,
  Play,
  RotateCcw,
  Shuffle,
  SkipBack,
  SkipForward,
  FastForward,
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
import {
  ComparisonSuiteResult,
  compareRoadAlgorithms,
  pickDeterministicReachablePair,
} from '@/domain/comparison/comparisonEngine';
import { buildSyntheticRoadNetwork } from '@/domain/benchmark/benchmarkEngine';
import { ALGORITHM_REGISTRY } from '@/domain/routing/registry';
import { generateRandomTrafficScenario } from '@/domain/scenario/scenarioEngine';
import { MapBounds, RecordingLevel, TravelProfile } from '@/domain/types';
import { GraphAlgorithmId, GraphCostMode } from '@/lib/algorithms/graphVersions';
import { BUNDLED_DATASETS } from '@/infrastructure/datasets/bundledDatasets';
import { RoadGraph, buildRoadGraph } from '@/lib/data/buildGraph';
import { SpatialIndex } from '@/lib/data/graphSnapping';
import { useSimStore } from '@/store/useSimStore';

const CompareMapCanvas = dynamic(() => import('@/components/CompareMapCanvas'), {
  ssr: false,
  loading: () => (
    <div className="w-full h-72 flex items-center justify-center bg-surface border border-line rounded-md">
      <Spinner size={18} />
      <span className="ml-2 text-xs text-fg-muted">Loading map comparison views...</span>
    </div>
  ),
});

const ROAD_COMPARE_ALGOS: GraphAlgorithmId[] = [
  'bidirectional_astar',
  'astar',
  'weighted_astar',
  'dijkstra',
  'bidirectional_dijkstra',
  'greedy',
  'bidirectional_bfs',
  'bfs',
  'dfs',
  'lpa_star',
  'd_star_lite',
  'yens_k_shortest',
];

const emptySubscribe = () => () => {};

export default function ComparePage() {
  const isClient = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );
  const storeGraph = useSimStore((s) => s.roadGraph);
  const storeBounds = useSimStore((s) => s.bounds);
  const darkMode = useSimStore((s) => s.darkMode);
  const colorBlindPalette = useSimStore((s) => s.colorBlindPalette);

  const [datasetId, setDatasetId] = useState<string>(
    storeGraph ? 'active' : BUNDLED_DATASETS[0].id
  );
  const [selectedAlgos, setSelectedAlgos] = useState<GraphAlgorithmId[]>([
    'astar',
    'dijkstra',
  ]);
  const [costMode, setCostMode] = useState<GraphCostMode>('shortest');
  const [profile, setProfile] = useState<TravelProfile>('driving');
  const [recordingLevel, setRecordingLevel] = useState<RecordingLevel>('full');
  const [useSimulatedTraffic, setUseSimulatedTraffic] = useState(false);
  const [seed, setSeed] = useState(42);
  const [clickTarget, setClickTarget] = useState<'start' | 'end'>('start');

  // Playback state (keyed to current suite to avoid effect cascades)
  const [heatmapMode, setHeatmapMode] = useState(false);
  const [independentPlayback, setIndependentPlayback] = useState(false);
  const [playbackState, setPlaybackState] = useState<{
    suite: ComparisonSuiteResult | null;
    indices: number[];
  }>({ suite: null, indices: [] });
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState(30);
  const rafRef = useRef<number | null>(null);
  const playbackIndicesRef = useRef<number[]>([]);

  // Resolve graph + bounds + spatial index for selected dataset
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
      const { ways, name } = buildSyntheticRoadNetwork(24, 24, 202);
      const g = buildRoadGraph(ways);
      return {
        graph: g,
        bounds: g.bounds,
        spatialIndex: new SpatialIndex(g),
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
      datasetLabel: bundled.name,
    };
  }, [datasetId, storeGraph, storeBounds]);

  // User-clicked custom endpoints scoped to a specific graph
  const [customEndpoints, setCustomEndpoints] = useState<{
    graph: RoadGraph;
    startNode: number;
    endNode: number;
  } | null>(null);

  const endpoints = useMemo(() => {
    if (customEndpoints && customEndpoints.graph === graph) {
      return { startNode: customEndpoints.startNode, endNode: customEndpoints.endNode };
    }
    return pickDeterministicReachablePair(graph, profile, seed);
  }, [customEndpoints, graph, profile, seed]);

  // Re-pick deterministic reachable pair when seed button clicked
  const pickRandomPair = (nextSeed: number) => {
    setCustomEndpoints(null);
    setSeed(nextSeed);
    setIsPlaying(false);
  };

  // Execute comparison suite deterministically when parameters change
  const suite: ComparisonSuiteResult | null = useMemo(() => {
    if (!endpoints || selectedAlgos.length === 0) return null;
    const overlay = useSimulatedTraffic
      ? generateRandomTrafficScenario(graph, seed, {
          closureRatio: 0.04,
          congestionRatio: 0.25,
        })
      : null;

    return compareRoadAlgorithms(
      graph,
      selectedAlgos,
      endpoints.startNode,
      endpoints.endNode,
      costMode,
      profile,
      recordingLevel,
      overlay
    );
  }, [graph, endpoints, selectedAlgos, costMode, profile, recordingLevel, useSimulatedTraffic, seed]);

  const playbackIndices = useMemo(() => {
    if (!suite) return [];
    if (playbackState.suite === suite) return playbackState.indices;
    return suite.entries.map((e) => e.run.edgeIds.length);
  }, [suite, playbackState]);

  useEffect(() => {
    playbackIndicesRef.current = playbackIndices;
  }, [playbackIndices]);

  // Animation loop for replay
  useEffect(() => {
    if (!isPlaying || !suite) {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      return;
    }

    const stepFrame = () => {
      const current = playbackIndicesRef.current;
      let anyRemaining = false;
      const next = suite.entries.map((entry, idx) => {
        const maxLen = entry.run.edgeIds.length;
        const cur = current[idx] ?? 0;
        if (cur < maxLen) {
          const updated = Math.min(maxLen, cur + playbackSpeed);
          if (updated < maxLen) anyRemaining = true;
          return updated;
        }
        return maxLen;
      });

      playbackIndicesRef.current = next;
      setPlaybackState({ suite, indices: next });

      if (!anyRemaining) {
        setIsPlaying(false);
        return;
      }
      rafRef.current = requestAnimationFrame(stepFrame);
    };

    rafRef.current = requestAnimationFrame(stepFrame);
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [isPlaying, suite, playbackSpeed]);

  const toggleAlgorithm = (algo: GraphAlgorithmId) => {
    setIsPlaying(false);
    setSelectedAlgos((prev) => {
      if (prev.includes(algo)) {
        return prev.length <= 2 ? prev : prev.filter((a) => a !== algo);
      }
      if (prev.length >= 4) {
        return [...prev.slice(1), algo];
      }
      return [...prev, algo];
    });
  };

  const maxEventCount = suite
    ? Math.max(1, ...suite.entries.map((e) => e.run.edgeIds.length))
    : 1;
  const globalIndex =
    playbackIndices.length > 0 ? Math.max(...playbackIndices) : 0;

  const handleRestartReplay = () => {
    if (!suite) return;
    const zeros = suite.entries.map(() => 0);
    playbackIndicesRef.current = zeros;
    setPlaybackState({ suite, indices: zeros });
    setIsPlaying(true);
  };

  const handleStep = (delta: number) => {
    if (!suite) return;
    setIsPlaying(false);
    const next = suite.entries.map((entry, idx) =>
      Math.max(0, Math.min(entry.run.edgeIds.length, (playbackIndices[idx] ?? 0) + delta))
    );
    playbackIndicesRef.current = next;
    setPlaybackState({ suite, indices: next });
  };

  const handleJumpEnd = () => {
    if (!suite) return;
    setIsPlaying(false);
    const ends = suite.entries.map((e) => e.run.edgeIds.length);
    playbackIndicesRef.current = ends;
    setPlaybackState({ suite, indices: ends });
  };

  const handleMapClick = (lat: number, lng: number) => {
    const snap = spatialIndex.snap(lat, lng, profile);
    if (!snap) return;
    setIsPlaying(false);
    setCustomEndpoints((prev) => {
      const baseStart = prev && prev.graph === graph ? prev.startNode : endpoints?.startNode ?? snap.nodeId;
      const baseEnd = prev && prev.graph === graph ? prev.endNode : endpoints?.endNode ?? snap.nodeId;
      return {
        graph,
        startNode: clickTarget === 'start' ? snap.nodeId : baseStart,
        endNode: clickTarget === 'end' ? snap.nodeId : baseEnd,
      };
    });
    setClickTarget((t) => (t === 'start' ? 'end' : 'start'));
  };

  const maxRuntimeMs = suite
    ? Math.max(0.01, ...suite.entries.map((e) => e.run.runtimeMs))
    : 1;
  const maxExplored = suite
    ? Math.max(1, ...suite.entries.map((e) => e.run.exploredEdgeCount))
    : 1;

  return (
    <div className="h-screen w-screen bg-bg text-fg flex flex-col overflow-hidden">
      {/* Header */}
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
          <h1 className="text-base font-semibold text-fg">Algorithm Comparison Laboratory</h1>
          <Badge variant="neutral" className="hidden sm:inline-flex font-mono text-[10px]">
            {datasetLabel} · {graph.nodeCount.toLocaleString()} nodes
          </Badge>
        </div>

        <div className="flex items-center gap-2 text-xs">
          <Link
            href="/benchmark"
            className="px-2.5 py-1 rounded border border-line bg-surface-2 hover:text-primary transition-colors"
          >
            Open Benchmark Lab
          </Link>
        </div>
      </header>

      <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden">
        {/* Configuration Sidebar */}
        <aside className="w-full lg:w-80 bg-surface border-b lg:border-b-0 lg:border-r border-line p-4 space-y-4 overflow-y-auto shrink-0">
          <Card title="1. Dataset & Endpoints" description="Shared immutable graph">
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
                  { value: 'synthetic_medium', label: 'Synthetic Street Grid (24×24)' },
                ]}
              />

              <div className="flex items-center justify-between gap-2 text-xs">
                <Button
                  variant="secondary"
                  fullWidth
                  leadingIcon={<Shuffle size={14} />}
                  onClick={() => pickRandomPair(seed + 1)}
                >
                  New endpoint pair (#{seed})
                </Button>
              </div>

              <p className="text-[11px] text-fg-subtle leading-snug">
                Click any map panel to place{' '}
                <strong className="text-fg">
                  {clickTarget === 'start' ? 'Start (S)' : 'Destination (E)'}
                </strong>{' '}
                using nearest-road snapping.
              </p>
            </div>
          </Card>

          <Card title="2. Algorithms (Select 2–4)" description="Evaluated against identical input">
            <div className="grid grid-cols-1 gap-1.5">
              {ROAD_COMPARE_ALGOS.map((id) => {
                const cap = ALGORITHM_REGISTRY[id];
                const checked = selectedAlgos.includes(id);
                return (
                  <label
                    key={id}
                    className={`flex items-center justify-between px-2.5 py-1.5 rounded border text-xs cursor-pointer transition-colors ${
                      checked
                        ? 'border-primary bg-primary/5 text-fg font-medium'
                        : 'border-line bg-surface-2 text-fg-muted hover:text-fg'
                    }`}
                  >
                    <span className="flex items-center gap-2 truncate">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleAlgorithm(id)}
                        className="accent-[var(--primary)]"
                      />
                      <span className="truncate">{cap.name}</span>
                    </span>
                    <span className="text-[10px] font-mono text-fg-subtle ml-2 shrink-0">
                      {cap.optimalityGuarantee === 'optimal'
                        ? 'optimal'
                        : cap.optimalityGuarantee === 'optimal_unweighted_4dir'
                          ? 'equal-cost only'
                          : cap.optimalityGuarantee === 'bounded_suboptimal'
                            ? 'bounded'
                            : 'not optimal'}
                    </span>
                  </label>
                );
              })}
            </div>
          </Card>

          <Card title="3. Objective & Scenario" description="Profile, cost model & recording">
            <div className="space-y-3">
              <div>
                <label className="text-xs font-medium text-fg block mb-1">Travel profile</label>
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
              </div>

              <div>
                <label className="text-xs font-medium text-fg block mb-1">Cost model</label>
                <SegmentedControl<GraphCostMode>
                  size="sm"
                  value={costMode}
                  onChange={setCostMode}
                  options={[
                    { value: 'shortest', label: 'Shortest Dist' },
                    { value: 'fastest', label: 'Fastest Time' },
                  ]}
                />
              </div>

              <div>
                <label className="text-xs font-medium text-fg block mb-1">Recording</label>
                <SegmentedControl<RecordingLevel>
                  size="sm"
                  value={recordingLevel}
                  onChange={setRecordingLevel}
                  options={[
                    { value: 'full', label: 'Full' },
                    { value: 'compact', label: 'Compact' },
                    { value: 'none', label: 'None' },
                  ]}
                />
              </div>

              <label className="flex items-center justify-between pt-1 border-t border-line text-xs cursor-pointer">
                <span>Apply simulated traffic overlay</span>
                <input
                  type="checkbox"
                  checked={useSimulatedTraffic}
                  onChange={(e) => setUseSimulatedTraffic(e.target.checked)}
                />
              </label>
              {useSimulatedTraffic && (
                <p className="text-[11px] text-warning bg-warning-bg border border-warning/20 rounded px-2 py-1">
                  Simulated traffic enabled (seed #{seed}; deterministic overlay, not live traffic).
                </p>
              )}
            </div>
          </Card>
        </aside>

        {/* Main Workspace */}
        <main className="flex-1 p-4 space-y-4 overflow-y-auto">
          {/* Fairness Validation Banner */}
          {suite && (
            <div
              role="status"
              className={`rounded-md border px-3.5 py-2.5 text-xs flex items-start gap-2.5 ${
                suite.fairness.isFair
                  ? 'bg-surface border-line text-fg'
                  : 'bg-warning-bg border-warning/40 text-warning'
              }`}
            >
              {suite.fairness.isFair ? (
                <CheckCircle2 size={16} className="shrink-0 mt-0.5 text-success" />
              ) : (
                <AlertTriangle size={16} className="shrink-0 mt-0.5 shrink-0" />
              )}
              <div className="space-y-1">
                <div className="font-semibold">
                  {suite.fairness.isFair
                    ? `Fair Comparison Verified — ${suite.fairness.objectiveSummary}`
                    : `Fairness Notice — ${suite.fairness.objectiveSummary}`}
                </div>
                {suite.fairness.warnings.map((w, idx) => (
                  <p key={idx} className="leading-snug opacity-90">
                    {w}
                  </p>
                ))}
              </div>
            </div>
          )}

          {/* Playback Controls Bar (explicitly separate from compute runtime) */}
          {suite && (
            <Card title="Synchronized & Independent Playback" description="Controls visual replay speed only (does not affect reported compute ms)">
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-1.5">
                    <Button
                      variant="primary"
                      leadingIcon={isPlaying ? <Pause size={14} /> : <Play size={14} />}
                      onClick={() => setIsPlaying((p) => !p)}
                    >
                      {isPlaying ? 'Pause' : 'Play'}
                    </Button>
                    <Button
                      variant="secondary"
                      leadingIcon={<RotateCcw size={14} />}
                      onClick={handleRestartReplay}
                    >
                      Restart
                    </Button>
                    <Button
                      variant="ghost"
                      leadingIcon={<SkipBack size={14} />}
                      onClick={() => handleStep(-20)}
                      aria-label="Step backward"
                    >
                      -20
                    </Button>
                    <Button
                      variant="ghost"
                      leadingIcon={<SkipForward size={14} />}
                      onClick={() => handleStep(20)}
                      aria-label="Step forward"
                    >
                      +20
                    </Button>
                    <Button
                      variant="ghost"
                      leadingIcon={<FastForward size={14} />}
                      onClick={handleJumpEnd}
                    >
                      End
                    </Button>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 text-xs">
                    <button
                      type="button"
                      onClick={() => setHeatmapMode((v) => !v)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded border transition-colors ${
                        heatmapMode
                          ? 'border-primary bg-primary/10 text-primary font-medium'
                          : 'border-line bg-surface-2 text-fg-muted hover:text-fg'
                      }`}
                    >
                      <Flame size={13} />
                      <span>Heatmap {heatmapMode ? 'On' : 'Off'}</span>
                    </button>

                    <label className="flex items-center gap-1.5 cursor-pointer text-fg-muted">
                      <input
                        type="checkbox"
                        checked={independentPlayback}
                        onChange={(e) => setIndependentPlayback(e.target.checked)}
                      />
                      <span>Independent scrubbers</span>
                    </label>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-center">
                  {!independentPlayback ? (
                    <div>
                      <div className="flex justify-between text-[11px] text-fg-subtle mb-1">
                        <span>Shared Timeline</span>
                        <span className="font-mono">
                          {globalIndex.toLocaleString()} / {maxEventCount.toLocaleString()}
                        </span>
                      </div>
                      <input
                        type="range"
                        aria-label="Shared playback timeline"
                        min={0}
                        max={maxEventCount}
                        value={Math.min(globalIndex, maxEventCount)}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          setIsPlaying(false);
                          const next = suite.entries.map((entry) =>
                            Math.min(v, entry.run.edgeIds.length)
                          );
                          playbackIndicesRef.current = next;
                          setPlaybackState({ suite, indices: next });
                        }}
                        className="w-full accent-[var(--primary)]"
                      />
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {suite.entries.map((entry, idx) => (
                        <div key={entry.algorithm}>
                          <div className="flex justify-between text-[11px] text-fg-subtle">
                            <span>{entry.shortName}</span>
                            <span className="font-mono">
                              {(playbackIndices[idx] ?? 0).toLocaleString()} /{' '}
                              {entry.run.edgeIds.length.toLocaleString()}
                            </span>
                          </div>
                          <input
                            type="range"
                            aria-label={`${entry.name} timeline`}
                            min={0}
                            max={Math.max(1, entry.run.edgeIds.length)}
                            value={playbackIndices[idx] ?? 0}
                            onChange={(e) => {
                              const val = Number(e.target.value);
                              setIsPlaying(false);
                              const next = playbackIndices.map((cur, pIdx) =>
                                pIdx === idx ? val : cur
                              );
                              playbackIndicesRef.current = next;
                              setPlaybackState({ suite, indices: next });
                            }}
                            className="w-full accent-[var(--primary)]"
                          />
                        </div>
                      ))}
                    </div>
                  )}

                  <Slider
                    label="Animation playback speed"
                    unit="events/frame"
                    min={5}
                    max={250}
                    step={5}
                    value={playbackSpeed}
                    onChange={setPlaybackSpeed}
                  />
                </div>
              </div>
            </Card>
          )}

          {/* Synchronized Multi-Map Canvas Panels */}
          {suite && endpoints && (
            <CompareMapCanvas
              graph={graph}
              bounds={bounds}
              entries={suite.entries}
              playbackIndices={playbackIndices}
              startNode={endpoints.startNode}
              endNode={endpoints.endNode}
              heatmapMode={heatmapMode}
              darkMode={darkMode}
              colorBlindPalette={colorBlindPalette}
              onMapClick={handleMapClick}
            />
          )}

          {/* Comparison Metrics Table + SVG Bar Chart */}
          {suite && (
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
              <Card title="Algorithm Metrics Comparison" description="Pure computation time vs search work & optimality gap">
                <div className="overflow-x-auto">
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-line text-left text-fg-subtle">
                        <th className="py-2 pr-3 font-medium">Algorithm</th>
                        <th className="py-2 pr-3 font-medium">Compute</th>
                        <th className="py-2 pr-3 font-medium">Visited</th>
                        <th className="py-2 pr-3 font-medium">Edges</th>
                        <th className="py-2 pr-3 font-medium">Distance</th>
                        <th className="py-2 pr-3 font-medium">Time</th>
                        <th className="py-2 font-medium">Opt. Gap</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line font-mono">
                      {suite.entries.map((entry) => (
                        <tr key={entry.algorithm}>
                          <td className="py-2 pr-3 font-sans font-medium text-fg">
                            {entry.shortName}
                          </td>
                          <td className="py-2 pr-3">
                            {isClient ? `${entry.run.runtimeMs.toFixed(2)} ms` : '—'}
                          </td>
                          <td className="py-2 pr-3">
                            {entry.run.visitedNodeCount.toLocaleString()}
                          </td>
                          <td className="py-2 pr-3">
                            {entry.run.exploredEdgeCount.toLocaleString()}
                          </td>
                          <td className="py-2 pr-3">
                            {entry.run.found
                              ? `${(entry.run.distanceMeters / 1000).toFixed(2)} km`
                              : 'No path'}
                          </td>
                          <td className="py-2 pr-3">
                            {entry.run.found
                              ? `${Math.round(entry.run.travelTimeSeconds)} s`
                              : '—'}
                          </td>
                          <td className="py-2">
                            {entry.optimalityGapPercent === null
                              ? '—'
                              : entry.optimalityGapPercent === 0
                              ? '0.0%'
                              : `+${entry.optimalityGapPercent}%`}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>

              <Card title="Visual Exploration & Compute Breakdown" description="Relative compute latency vs explored edges">
                <div className="space-y-3 text-xs">
                  {suite.entries.map((entry) => {
                    const computePct = isClient
                      ? Math.max(4, Math.round((entry.run.runtimeMs / maxRuntimeMs) * 100))
                      : 0;
                    const exploredPct = Math.max(
                      4,
                      Math.round((entry.run.exploredEdgeCount / maxExplored) * 100)
                    );
                    return (
                      <div key={entry.algorithm} className="space-y-1">
                        <div className="flex justify-between font-medium">
                          <span>{entry.shortName}</span>
                          <span className="font-mono text-fg-subtle">
                            {isClient ? `${entry.run.runtimeMs.toFixed(2)} ms` : '—'} ·{' '}
                            {entry.run.exploredEdgeCount.toLocaleString()} edges
                            {entry.peakActiveFrontierEstimate !== null
                              ? ` · peak frontier ~${entry.peakActiveFrontierEstimate}`
                              : ''}
                          </span>
                        </div>
                        <div className="w-full h-2 bg-surface-2 rounded overflow-hidden border border-line">
                          <div
                            className="h-full bg-primary"
                            style={{ width: `${computePct}%` }}
                            title={
                              isClient
                                ? `Compute runtime: ${entry.run.runtimeMs.toFixed(2)} ms`
                                : 'Compute runtime'
                            }
                          />
                        </div>
                        <div className="w-full h-2 bg-surface-2 rounded overflow-hidden border border-line">
                          <div
                            className="h-full bg-[var(--viz-visited)]"
                            style={{ width: `${exploredPct}%` }}
                            title={`Explored edges: ${entry.run.exploredEdgeCount}`}
                          />
                        </div>
                      </div>
                    );
                  })}
                  <div className="flex items-center gap-4 pt-1 text-[11px] text-fg-subtle">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 bg-primary inline-block rounded-sm" />
                      Compute time (ms)
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 bg-[var(--viz-visited)] inline-block rounded-sm" />
                      Edges explored
                    </span>
                  </div>
                </div>
              </Card>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
