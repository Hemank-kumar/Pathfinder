import {
  ALGORITHM_REGISTRY,
} from '@/domain/routing/registry';
import { pickDeterministicReachablePair } from '@/domain/comparison/comparisonEngine';
import { mulberry32 } from '@/domain/scenario/scenarioEngine';
import { RecordingLevel, RoadWay, TravelProfile } from '@/domain/types';
import {
  GraphAlgorithmId,
  GraphCostMode,
  runGraphAlgorithm,
  runGraphDijkstra,
} from '@/lib/algorithms/graphVersions';
import { RoadGraph, buildRoadGraph } from '@/lib/data/buildGraph';
import { BUNDLED_DATASETS } from '@/infrastructure/datasets/bundledDatasets';

export type BenchmarkDatasetPresetId =
  | 'active'
  | 'synthetic_small'
  | 'synthetic_medium'
  | 'synthetic_large'
  | string; // bundled dataset ids e.g. 'paris-central-bundled'

export interface BenchmarkConfig {
  datasetId: BenchmarkDatasetPresetId;
  algorithms: GraphAlgorithmId[];
  costMode: GraphCostMode;
  profile: TravelProfile;
  recordingLevel: RecordingLevel;
  seed: number;
  pairsCount: number;
  repetitions: number;
  warmupIterations: number;
}

export interface BenchmarkAlgorithmStats {
  algorithm: GraphAlgorithmId;
  name: string;
  sampleCount: number;
  successRatePercent: number;
  medianMs: number;
  p95Ms: number;
  meanMs: number;
  minMs: number;
  maxMs: number;
  medianVisitedNodes: number;
  medianExploredEdges: number;
  medianEventCount: number;
  medianDistanceMeters: number;
  medianTravelTimeSeconds: number;
  medianOptimalityGapPercent: number | null;
}

export interface BenchmarkEnvironmentMetadata {
  timestampIso: string;
  userAgent: string;
  platform: string;
  hardwareConcurrency: number | null;
  usedJSHeapBytesStart: number | null;
  usedJSHeapBytesEnd: number | null;
}

export interface BenchmarkReport {
  config: BenchmarkConfig;
  datasetName: string;
  datasetBuildMs: number;
  nodeCount: number;
  edgeCount: number;
  componentCount: number;
  pairCountEvaluated: number;
  endToEndLatencyMs: number;
  results: BenchmarkAlgorithmStats[];
  environment: BenchmarkEnvironmentMetadata;
}

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

function readUsedJSHeapBytes(): number | null {
  if (typeof performance === 'undefined') return null;
  const perf = performance as Performance & {
    memory?: { usedJSHeapSize?: number };
  };
  const bytes = perf.memory?.usedJSHeapSize;
  return typeof bytes === 'number' && Number.isFinite(bytes) ? bytes : null;
}

export function percentile(sortedValues: number[], q: number): number {
  if (sortedValues.length === 0) return 0;
  if (sortedValues.length === 1) return sortedValues[0];
  const idx = Math.min(
    sortedValues.length - 1,
    Math.max(0, Math.ceil(q * sortedValues.length) - 1)
  );
  return sortedValues[idx];
}

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0) {
    return (sorted[mid - 1] + sorted[mid]) / 2;
  }
  return sorted[mid];
}

/**
 * Generates deterministic synthetic road networks of configurable grid dimensions
 * (`rows x cols`) with mixed highway classes and speeds for reproducible scaling benchmarks.
 */
export function buildSyntheticRoadNetwork(
  rows: number,
  cols: number,
  seed: number = 1337
): { ways: RoadWay[]; name: string } {
  const rand = mulberry32(seed);
  const ways: RoadWay[] = [];
  let wayId = 50000;
  const south = 40.70;
  const north = south + rows * 0.0012;
  const west = -74.02;
  const east = west + cols * 0.0014;

  for (let r = 0; r < rows; r++) {
    const lat = south + (r / Math.max(1, rows - 1)) * (north - south);
    const points: [number, number][] = [];
    const nodeIds: number[] = [];
    for (let c = 0; c < cols; c++) {
      const lng = west + (c / Math.max(1, cols - 1)) * (east - west);
      points.push([lat, lng]);
      nodeIds.push(1_000_000 + r * cols + c);
    }
    const isArterial = r % 5 === 0;
    const oneway = !isArterial && r % 4 === 1 ? 'yes' : undefined;
    ways.push({
      id: wayId++,
      type: isArterial ? 'primary' : r % 2 === 0 ? 'secondary' : 'residential',
      name: `Benchmark Cross St ${r}`,
      oneway,
      maxspeed: isArterial ? 55 : Math.round(25 + rand() * 20),
      points,
      nodeIds,
    });
  }

  for (let c = 0; c < cols; c++) {
    const lng = west + (c / Math.max(1, cols - 1)) * (east - west);
    const points: [number, number][] = [];
    const nodeIds: number[] = [];
    for (let r = 0; r < rows; r++) {
      const lat = south + (r / Math.max(1, rows - 1)) * (north - south);
      points.push([lat, lng]);
      nodeIds.push(1_000_000 + r * cols + c);
    }
    const isAve = c % 5 === 0;
    ways.push({
      id: wayId++,
      type: isAve ? 'primary' : 'residential',
      name: `Benchmark Ave ${c}`,
      maxspeed: isAve ? 50 : Math.round(30 + rand() * 15),
      points,
      nodeIds,
    });
  }

  return {
    ways,
    name: `Synthetic Street Grid (${rows}×${cols})`,
  };
}

export function resolveBenchmarkDataset(
  datasetId: BenchmarkDatasetPresetId,
  activeGraph: RoadGraph | null,
  activeName: string = 'Active City Graph'
): { graph: RoadGraph; datasetName: string; buildMs: number } {
  if (datasetId === 'active' && activeGraph && activeGraph.nodeCount > 0) {
    return {
      graph: activeGraph,
      datasetName: activeName,
      buildMs: 0,
    };
  }

  if (datasetId === 'synthetic_small') {
    const { ways, name } = buildSyntheticRoadNetwork(12, 12, 101);
    const t0 = nowMs();
    const graph = buildRoadGraph(ways);
    return { graph, datasetName: name, buildMs: nowMs() - t0 };
  }

  if (datasetId === 'synthetic_medium') {
    const { ways, name } = buildSyntheticRoadNetwork(30, 30, 202);
    const t0 = nowMs();
    const graph = buildRoadGraph(ways);
    return { graph, datasetName: name, buildMs: nowMs() - t0 };
  }

  if (datasetId === 'synthetic_large') {
    const { ways, name } = buildSyntheticRoadNetwork(50, 50, 303);
    const t0 = nowMs();
    const graph = buildRoadGraph(ways);
    return { graph, datasetName: name, buildMs: nowMs() - t0 };
  }

  const bundled =
    BUNDLED_DATASETS.find((d) => d.id === datasetId) ?? BUNDLED_DATASETS[0];
  const t0 = nowMs();
  const graph = buildRoadGraph(bundled.roads, bundled.turnRestrictions);
  return {
    graph,
    datasetName: bundled.name,
    buildMs: nowMs() - t0,
  };
}

export function collectBenchmarkEnvironment(): BenchmarkEnvironmentMetadata {
  const nav =
    typeof navigator !== 'undefined'
      ? navigator
      : ({ userAgent: 'node', platform: typeof process !== 'undefined' ? process.platform : 'unknown' } as Partial<Navigator>);

  return {
    timestampIso: new Date().toISOString(),
    userAgent: nav.userAgent ?? 'unknown',
    platform: nav.platform ?? 'unknown',
    hardwareConcurrency:
      typeof nav.hardwareConcurrency === 'number' ? nav.hardwareConcurrency : null,
    usedJSHeapBytesStart: readUsedJSHeapBytes(),
    usedJSHeapBytesEnd: null,
  };
}

/**
 * Executes a reproducible multi-algorithm routing benchmark over seeded endpoint pairs.
 */
export function runRoadBenchmarkSuite(
  config: BenchmarkConfig,
  preloadedGraph: RoadGraph | null = null,
  preloadedName?: string,
  onProgress?: (percent: number, detail?: string) => void
): BenchmarkReport {
  const envStart = collectBenchmarkEnvironment();
  const suiteT0 = nowMs();

  const resolved = resolveBenchmarkDataset(config.datasetId, preloadedGraph, preloadedName);
  const { graph, datasetName, buildMs } = resolved;

  const pairsCount = Math.max(1, Math.min(50, Math.floor(config.pairsCount)));
  const repetitions = Math.max(1, Math.min(20, Math.floor(config.repetitions)));
  const warmupIterations = Math.max(0, Math.min(10, Math.floor(config.warmupIterations)));
  const uniqueAlgos = Array.from(new Set(config.algorithms));

  // Build deterministic reachable pairs
  const pairs: Array<{ startNode: number; endNode: number; optimalCost: number | null }> = [];
  for (let p = 0; p < pairsCount; p++) {
    const pair = pickDeterministicReachablePair(graph, config.profile, config.seed + p * 7919);
    if (!pair) continue;
    const baseline = runGraphDijkstra(
      graph,
      pair.startNode,
      pair.endNode,
      config.costMode,
      config.profile,
      'none'
    );
    const optimalCost = baseline.found
      ? config.costMode === 'fastest'
        ? baseline.travelTimeSeconds
        : baseline.distanceMeters
      : null;
    pairs.push({ ...pair, optimalCost });
  }

  const totalUnits = Math.max(1, uniqueAlgos.length * pairs.length);
  let completedUnits = 0;

  const results: BenchmarkAlgorithmStats[] = uniqueAlgos.map((algo) => {
    const cap = ALGORITHM_REGISTRY[algo];
    const runtimes: number[] = [];
    const visitedArr: number[] = [];
    const exploredArr: number[] = [];
    const eventsArr: number[] = [];
    const distArr: number[] = [];
    const timeArr: number[] = [];
    const gaps: number[] = [];
    let successCount = 0;

    for (let p = 0; p < pairs.length; p++) {
      const { startNode, endNode, optimalCost } = pairs[p];

      // Untimed warm-up iterations
      for (let w = 0; w < warmupIterations; w++) {
        runGraphAlgorithm(
          algo,
          graph,
          startNode,
          endNode,
          config.costMode,
          config.profile,
          config.recordingLevel
        );
      }

      // Measured repetitions
      for (let r = 0; r < repetitions; r++) {
        const t0 = nowMs();
        const run = runGraphAlgorithm(
          algo,
          graph,
          startNode,
          endNode,
          config.costMode,
          config.profile,
          config.recordingLevel
        );
        const elapsed = nowMs() - t0;

        runtimes.push(elapsed);
        visitedArr.push(run.visitedNodeCount);
        exploredArr.push(run.exploredEdgeCount);
        eventsArr.push(run.edgeIds.length);
        if (run.found) {
          successCount++;
          distArr.push(run.distanceMeters);
          timeArr.push(run.travelTimeSeconds);
          const cost = config.costMode === 'fastest' ? run.travelTimeSeconds : run.distanceMeters;
          if (optimalCost !== null && optimalCost > 0 && Number.isFinite(cost)) {
            const gap = ((cost - optimalCost) / optimalCost) * 100;
            gaps.push(Math.abs(gap) < 1e-6 ? 0 : gap);
          }
        }
      }

      completedUnits++;
      if (onProgress) {
        onProgress(Math.round((completedUnits / totalUnits) * 100));
      }
    }

    const sortedRuntimes = [...runtimes].sort((a, b) => a - b);
    const totalSamples = Math.max(1, runtimes.length);
    const sumRuntime = runtimes.reduce((acc, v) => acc + v, 0);

    return {
      algorithm: algo,
      name: cap?.name ?? algo,
      sampleCount: runtimes.length,
      successRatePercent: Number(((successCount / totalSamples) * 100).toFixed(1)),
      medianMs: Number(median(runtimes).toFixed(4)),
      p95Ms: Number(percentile(sortedRuntimes, 0.95).toFixed(4)),
      meanMs: Number((sumRuntime / totalSamples).toFixed(4)),
      minMs: sortedRuntimes.length > 0 ? Number(sortedRuntimes[0].toFixed(4)) : 0,
      maxMs:
        sortedRuntimes.length > 0
          ? Number(sortedRuntimes[sortedRuntimes.length - 1].toFixed(4))
          : 0,
      medianVisitedNodes: Math.round(median(visitedArr)),
      medianExploredEdges: Math.round(median(exploredArr)),
      medianEventCount: Math.round(median(eventsArr)),
      medianDistanceMeters: Number(median(distArr).toFixed(2)),
      medianTravelTimeSeconds: Number(median(timeArr).toFixed(2)),
      medianOptimalityGapPercent:
        gaps.length > 0 ? Number(median(gaps).toFixed(3)) : null,
    };
  });

  const endToEndLatencyMs = Number((nowMs() - suiteT0).toFixed(2));
  envStart.usedJSHeapBytesEnd = readUsedJSHeapBytes();

  return {
    config: { ...config, algorithms: uniqueAlgos, pairsCount, repetitions, warmupIterations },
    datasetName,
    datasetBuildMs: Number(buildMs.toFixed(2)),
    nodeCount: graph.nodeCount,
    edgeCount: graph.edgeCount,
    componentCount: graph.componentCount,
    pairCountEvaluated: pairs.length,
    endToEndLatencyMs,
    results,
    environment: envStart,
  };
}

export function benchmarkReportToJSON(report: BenchmarkReport): string {
  return JSON.stringify(report, null, 2);
}

function escapeCsvCell(val: string | number | null): string {
  if (val === null || val === undefined) return '';
  const str = String(val);
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function benchmarkReportToCSV(report: BenchmarkReport): string {
  const headers = [
    'datasetName',
    'nodeCount',
    'edgeCount',
    'costMode',
    'profile',
    'recordingLevel',
    'seed',
    'pairsEvaluated',
    'repetitions',
    'warmupIterations',
    'algorithm',
    'name',
    'sampleCount',
    'successRatePercent',
    'medianMs',
    'p95Ms',
    'meanMs',
    'minMs',
    'maxMs',
    'medianVisitedNodes',
    'medianExploredEdges',
    'medianEventCount',
    'medianDistanceMeters',
    'medianTravelTimeSeconds',
    'medianOptimalityGapPercent',
  ];

  const rows = report.results.map((r) => [
    report.datasetName,
    report.nodeCount,
    report.edgeCount,
    report.config.costMode,
    report.config.profile,
    report.config.recordingLevel,
    report.config.seed,
    report.pairCountEvaluated,
    report.config.repetitions,
    report.config.warmupIterations,
    r.algorithm,
    r.name,
    r.sampleCount,
    r.successRatePercent,
    r.medianMs,
    r.p95Ms,
    r.meanMs,
    r.minMs,
    r.maxMs,
    r.medianVisitedNodes,
    r.medianExploredEdges,
    r.medianEventCount,
    r.medianDistanceMeters,
    r.medianTravelTimeSeconds,
    r.medianOptimalityGapPercent,
  ]);

  return [headers.join(','), ...rows.map((row) => row.map(escapeCsvCell).join(','))].join('\n');
}
