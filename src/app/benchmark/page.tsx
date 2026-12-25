'use client';

import React, { useRef, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  Download,
  Play,
  Square,
  BarChart2,
  Cpu,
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
  BenchmarkAlgorithmStats,
  BenchmarkDatasetPresetId,
  BenchmarkReport,
  benchmarkReportToCSV,
  benchmarkReportToJSON,
} from '@/domain/benchmark/benchmarkEngine';
import { ALGORITHM_REGISTRY } from '@/domain/routing/registry';
import { RecordingLevel, TravelProfile } from '@/domain/types';
import { GraphAlgorithmId, GraphCostMode } from '@/lib/algorithms/graphVersions';
import { BUNDLED_DATASETS } from '@/infrastructure/datasets/bundledDatasets';
import {
  WorkerCancelledError,
  computeWorkerClient,
} from '@/infrastructure/workers/workerClient';
import { useSimStore } from '@/store/useSimStore';

const BENCHMARKABLE_ALGOS: GraphAlgorithmId[] = [
  'bidirectional_astar',
  'astar',
  'weighted_astar',
  'bidirectional_dijkstra',
  'dijkstra',
  'greedy',
  'bidirectional_bfs',
  'bfs',
  'dfs',
  'lpa_star',
  'd_star_lite',
  'yens_k_shortest',
];

function triggerDownload(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export default function BenchmarkPage() {
  const activeGraph = useSimStore((s) => s.roadGraph);
  const activeGraphId = useSimStore((s) => s.activeGraphId);

  const [datasetId, setDatasetId] = useState<BenchmarkDatasetPresetId>(
    activeGraph ? 'active' : 'synthetic_medium'
  );
  const [selectedAlgos, setSelectedAlgos] = useState<GraphAlgorithmId[]>([
    'astar',
    'weighted_astar',
    'bidirectional_dijkstra',
    'dijkstra',
  ]);
  const [costMode, setCostMode] = useState<GraphCostMode>('shortest');
  const [profile, setProfile] = useState<TravelProfile>('driving');
  const [recordingLevel, setRecordingLevel] = useState<RecordingLevel>('none');
  const [pairsCount, setPairsCount] = useState(5);
  const [repetitions, setRepetitions] = useState(3);
  const [warmupIterations, setWarmupIterations] = useState(1);
  const [seed, setSeed] = useState(1337);

  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [report, setReport] = useState<BenchmarkReport | null>(null);
  const activeRequestIdRef = useRef<string | null>(null);

  const toggleAlgo = (algo: GraphAlgorithmId) => {
    setSelectedAlgos((prev) => {
      if (prev.includes(algo)) {
        return prev.length <= 1 ? prev : prev.filter((a) => a !== algo);
      }
      return [...prev, algo];
    });
  };

  const handleRun = async () => {
    setRunning(true);
    setProgress(0);
    setErrorMsg(null);
    try {
      const result = await computeWorkerClient.runBenchmark(
        {
          datasetId,
          algorithms: selectedAlgos,
          costMode,
          profile,
          recordingLevel,
          seed,
          pairsCount,
          repetitions,
          warmupIterations,
        },
        {
          graphId: activeGraphId ?? undefined,
          graph: activeGraph,
          activeName: 'Active Simulator Road Network',
          onProgress: (_phase, pct) => setProgress(pct),
          onRequestCreated: (reqId) => {
            activeRequestIdRef.current = reqId;
          },
        }
      );
      setReport(result);
    } catch (err: unknown) {
      if (!(err instanceof WorkerCancelledError)) {
        setErrorMsg(err instanceof Error ? err.message : 'Benchmark execution failed');
      }
    } finally {
      activeRequestIdRef.current = null;
      setRunning(false);
    }
  };

  const handleCancel = () => {
    if (activeRequestIdRef.current) {
      computeWorkerClient.cancelRequest(activeRequestIdRef.current);
      activeRequestIdRef.current = null;
    }
    setRunning(false);
  };

  const maxP95 = report
    ? Math.max(0.01, ...report.results.map((r) => r.p95Ms))
    : 1;
  const maxVisited = report
    ? Math.max(1, ...report.results.map((r) => r.medianVisitedNodes))
    : 1;

  const formatHeap = (bytes: number | null) =>
    bytes === null ? 'N/A (not exposed by browser)' : `${(bytes / (1024 * 1024)).toFixed(2)} MB`;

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
          <h1 className="text-base font-semibold text-fg">Benchmarking Laboratory</h1>
          <Badge variant="neutral" className="hidden sm:inline-flex text-[10px] font-mono">
            Web Worker Offloaded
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
        {/* Left Benchmark Controls */}
        <aside className="w-full lg:w-80 bg-surface border-b lg:border-b-0 lg:border-r border-line p-4 space-y-4 overflow-y-auto shrink-0">
          <Card title="1. Dataset & Seed" description="Select graph size or loaded extract">
            <div className="space-y-3">
              <Select
                label="Graph dataset"
                value={datasetId}
                onChange={(e) => setDatasetId(e.target.value)}
                options={[
                  ...(activeGraph
                    ? [{ value: 'active', label: 'Active Simulator Region' }]
                    : []),
                  ...BUNDLED_DATASETS.map((d) => ({ value: d.id, label: d.name })),
                  { value: 'synthetic_small', label: 'Synthetic Small (12×12 streets)' },
                  { value: 'synthetic_medium', label: 'Synthetic Medium (30×30 streets)' },
                  { value: 'synthetic_large', label: 'Synthetic Large (50×50 streets)' },
                ]}
              />

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-xs font-medium text-fg block mb-1">Random seed</label>
                  <input
                    type="number"
                    value={seed}
                    onChange={(e) => setSeed(Number(e.target.value) || 0)}
                    className="w-full px-2.5 py-1.5 text-xs font-mono rounded border border-line bg-surface text-fg"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-fg block mb-1">Warm-ups</label>
                  <input
                    type="number"
                    min={0}
                    max={10}
                    value={warmupIterations}
                    onChange={(e) =>
                      setWarmupIterations(Math.max(0, Math.min(10, Number(e.target.value) || 0)))
                    }
                    className="w-full px-2.5 py-1.5 text-xs font-mono rounded border border-line bg-surface text-fg"
                  />
                </div>
              </div>

              <Slider
                label="Origin-destination pairs"
                min={1}
                max={20}
                step={1}
                value={pairsCount}
                onChange={setPairsCount}
              />

              <Slider
                label="Measured repetitions / pair"
                min={1}
                max={10}
                step={1}
                value={repetitions}
                onChange={setRepetitions}
              />
            </div>
          </Card>

          <Card title="2. Algorithms" description="Executed sequentially per pair">
            <div className="grid grid-cols-1 gap-1.5 max-h-56 overflow-y-auto pr-1">
              {BENCHMARKABLE_ALGOS.map((id) => {
                const cap = ALGORITHM_REGISTRY[id];
                const checked = selectedAlgos.includes(id);
                return (
                  <label
                    key={id}
                    className={`flex items-center justify-between px-2.5 py-1.5 rounded border text-xs cursor-pointer ${
                      checked
                        ? 'border-primary bg-primary/5 text-fg font-medium'
                        : 'border-line bg-surface-2 text-fg-muted'
                    }`}
                  >
                    <span className="flex items-center gap-2 truncate">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleAlgo(id)}
                        className="accent-[var(--primary)]"
                      />
                      <span className="truncate">{cap.name}</span>
                    </span>
                  </label>
                );
              })}
            </div>
          </Card>

          <Card title="3. Objective & Instrumentation">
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
                <label className="text-xs font-medium text-fg block mb-1">Routing objective</label>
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
                <label className="text-xs font-medium text-fg block mb-1">
                  Event recording overhead
                </label>
                <SegmentedControl<RecordingLevel>
                  size="sm"
                  value={recordingLevel}
                  onChange={setRecordingLevel}
                  options={[
                    { value: 'none', label: 'None (Pure)' },
                    { value: 'compact', label: 'Compact' },
                    { value: 'full', label: 'Full' },
                  ]}
                />
              </div>

              {!running ? (
                <Button
                  variant="primary"
                  fullWidth
                  leadingIcon={<Play size={15} />}
                  onClick={handleRun}
                >
                  Run Benchmark Suite
                </Button>
              ) : (
                <Button
                  variant="secondary"
                  fullWidth
                  className="text-danger border-danger/40"
                  leadingIcon={<Square size={14} />}
                  onClick={handleCancel}
                >
                  Cancel ({progress}%)
                </Button>
              )}

              {errorMsg && (
                <p className="text-xs text-danger bg-danger-bg border border-danger/30 rounded p-2">
                  {errorMsg}
                </p>
              )}
            </div>
          </Card>
        </aside>

        {/* Main Results Pane */}
        <main className="flex-1 p-4 space-y-4 overflow-y-auto">
          {running && (
            <Card title="Executing Benchmark in Web Worker">
              <div className="space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-2 text-fg-muted">
                    <Spinner size={14} /> Running {selectedAlgos.length} algorithm(s) ×{' '}
                    {pairsCount} pair(s) × {repetitions} repetition(s)...
                  </span>
                  <span className="font-mono font-semibold">{progress}%</span>
                </div>
                <div className="w-full h-2 bg-surface-2 rounded border border-line overflow-hidden">
                  <div
                    className="h-full bg-primary transition-all duration-150"
                    style={{ width: `${progress}%` }}
                  />
                </div>
              </div>
            </Card>
          )}

          {!report && !running && (
            <div className="border border-dashed border-line rounded-md p-8 text-center space-y-2 bg-surface">
              <BarChart2 size={28} className="mx-auto text-fg-subtle" />
              <h2 className="text-sm font-semibold text-fg">Ready to Benchmark</h2>
              <p className="text-xs text-fg-muted max-w-md mx-auto">
                Configure dataset size, seeded origin-destination pairs, warm-up passes, and
                algorithms on the left, then execute off-thread in the compute Web Worker.
              </p>
            </div>
          )}

          {report && (
            <>
              {/* Top Export & Metadata Header */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-fg">
                    Results: {report.datasetName}
                  </h2>
                  <p className="text-xs text-fg-subtle font-mono">
                    {report.nodeCount.toLocaleString()} nodes ·{' '}
                    {report.edgeCount.toLocaleString()} edges · {report.componentCount}{' '}
                    component(s) · Recording: {report.config.recordingLevel}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <Button
                    variant="secondary"
                    leadingIcon={<Download size={14} />}
                    onClick={() =>
                      triggerDownload(
                        `pathfinder-benchmark-${report.config.seed}.csv`,
                        benchmarkReportToCSV(report),
                        'text/csv;charset=utf-8'
                      )
                    }
                  >
                    Download CSV
                  </Button>
                  <Button
                    variant="secondary"
                    leadingIcon={<Download size={14} />}
                    onClick={() =>
                      triggerDownload(
                        `pathfinder-benchmark-${report.config.seed}.json`,
                        benchmarkReportToJSON(report),
                        'application/json'
                      )
                    }
                  >
                    Download JSON
                  </Button>
                </div>
              </div>

              {/* KPI Cards */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                <div className="p-3 bg-surface border border-line rounded-md">
                  <span className="text-fg-subtle">Graph Build Time</span>
                  <div className="text-lg font-mono font-semibold text-fg mt-0.5">
                    {report.datasetBuildMs.toFixed(2)} ms
                  </div>
                </div>
                <div className="p-3 bg-surface border border-line rounded-md">
                  <span className="text-fg-subtle">End-to-End Suite</span>
                  <div className="text-lg font-mono font-semibold text-fg mt-0.5">
                    {report.endToEndLatencyMs.toFixed(1)} ms
                  </div>
                </div>
                <div className="p-3 bg-surface border border-line rounded-md">
                  <span className="text-fg-subtle">Evaluated Samples / Algo</span>
                  <div className="text-lg font-mono font-semibold text-fg mt-0.5">
                    {report.pairCountEvaluated * report.config.repetitions} runs
                  </div>
                </div>
                <div className="p-3 bg-surface border border-line rounded-md">
                  <span className="text-fg-subtle">Heap Used (End)</span>
                  <div className="text-sm font-mono font-semibold text-fg mt-1 truncate">
                    {formatHeap(report.environment.usedJSHeapBytesEnd)}
                  </div>
                </div>
              </div>

              {/* Charts Grid */}
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                <Card
                  title="Latency Distribution (Median vs p95 ms)"
                  description="Lower is faster; measured via performance.now()"
                >
                  <div className="space-y-3 text-xs">
                    {report.results.map((r: BenchmarkAlgorithmStats) => (
                      <div key={r.algorithm} className="space-y-1">
                        <div className="flex justify-between">
                          <span className="font-medium text-fg">{r.name}</span>
                          <span className="font-mono text-fg-subtle">
                            med {r.medianMs.toFixed(3)} ms · p95 {r.p95Ms.toFixed(3)} ms
                          </span>
                        </div>
                        <div className="w-full h-2.5 bg-surface-2 border border-line rounded overflow-hidden relative">
                          <div
                            className="h-full bg-primary/35 absolute left-0 top-0"
                            style={{
                              width: `${Math.max(3, Math.round((r.p95Ms / maxP95) * 100))}%`,
                            }}
                          />
                          <div
                            className="h-full bg-primary relative z-10"
                            style={{
                              width: `${Math.max(2, Math.round((r.medianMs / maxP95) * 100))}%`,
                            }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </Card>

                <Card
                  title="Search Space Work (Median Visited Nodes)"
                  description="Fewer expanded nodes yields tighter heuristic pruning"
                >
                  <div className="space-y-3 text-xs">
                    {report.results.map((r: BenchmarkAlgorithmStats) => (
                      <div key={r.algorithm} className="space-y-1">
                        <div className="flex justify-between">
                          <span className="font-medium text-fg">{r.name}</span>
                          <span className="font-mono text-fg-subtle">
                            {r.medianVisitedNodes.toLocaleString()} nodes ·{' '}
                            {r.medianEventCount.toLocaleString()} events
                          </span>
                        </div>
                        <div className="w-full h-2.5 bg-surface-2 border border-line rounded overflow-hidden">
                          <div
                            className="h-full bg-[var(--viz-visited)]"
                            style={{
                              width: `${Math.max(
                                3,
                                Math.round((r.medianVisitedNodes / maxVisited) * 100)
                              )}%`,
                            }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </Card>
              </div>

              {/* Detailed Table */}
              <Card title="Measured Benchmark Table">
                <div className="overflow-x-auto">
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-line text-left text-fg-subtle">
                        <th className="py-2 pr-3 font-medium">Algorithm</th>
                        <th className="py-2 pr-3 font-medium">Success</th>
                        <th className="py-2 pr-3 font-medium">Median ms</th>
                        <th className="py-2 pr-3 font-medium">p95 ms</th>
                        <th className="py-2 pr-3 font-medium">Min / Max ms</th>
                        <th className="py-2 pr-3 font-medium">Visited</th>
                        <th className="py-2 pr-3 font-medium">Edges</th>
                        <th className="py-2 pr-3 font-medium">Events</th>
                        <th className="py-2 font-medium">Opt. Gap</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line font-mono">
                      {report.results.map((r) => (
                        <tr key={r.algorithm}>
                          <td className="py-2 pr-3 font-sans font-medium text-fg">{r.name}</td>
                          <td className="py-2 pr-3">{r.successRatePercent}%</td>
                          <td className="py-2 pr-3">{r.medianMs.toFixed(3)}</td>
                          <td className="py-2 pr-3">{r.p95Ms.toFixed(3)}</td>
                          <td className="py-2 pr-3">
                            {r.minMs.toFixed(2)} / {r.maxMs.toFixed(2)}
                          </td>
                          <td className="py-2 pr-3">{r.medianVisitedNodes.toLocaleString()}</td>
                          <td className="py-2 pr-3">{r.medianExploredEdges.toLocaleString()}</td>
                          <td className="py-2 pr-3">{r.medianEventCount.toLocaleString()}</td>
                          <td className="py-2">
                            {r.medianOptimalityGapPercent === null
                              ? '—'
                              : `${r.medianOptimalityGapPercent}%`}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>

              {/* Environment Reproducibility Card */}
              <Card
                title="Reproducibility & Environment Metadata"
                description="Included automatically in JSON/CSV exports"
              >
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs font-mono text-fg-muted">
                  <div className="flex items-center gap-2">
                    <Cpu size={14} className="text-fg-subtle shrink-0" />
                    <span>
                      Platform: {report.environment.platform} · Cores:{' '}
                      {report.environment.hardwareConcurrency ?? 'N/A'}
                    </span>
                  </div>
                  <div>Timestamp: {report.environment.timestampIso}</div>
                  <div>
                    Seed: {report.config.seed} · Pairs: {report.pairCountEvaluated} · Warmups:{' '}
                    {report.config.warmupIterations} · Reps: {report.config.repetitions}
                  </div>
                  <div>
                    Heap Start: {formatHeap(report.environment.usedJSHeapBytesStart)} | End:{' '}
                    {formatHeap(report.environment.usedJSHeapBytesEnd)}
                  </div>
                </div>
              </Card>
            </>
          )}
        </main>
      </div>
    </div>
  );
}
