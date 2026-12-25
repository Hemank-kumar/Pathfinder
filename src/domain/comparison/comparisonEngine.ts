import {
  ALGORITHM_REGISTRY,
  UnifiedAlgorithmId,
  isAlgorithmOptimalFor,
} from '@/domain/routing/registry';
import { ScenarioOverlay, mulberry32, runDijkstraWithOverlay } from '@/domain/scenario/scenarioEngine';
import { RecordingLevel, TravelProfile } from '@/domain/types';
import {
  GraphAlgorithmId,
  GraphCostMode,
  GraphRun,
  runGraphAlgorithm,
  runGraphDijkstra,
} from '@/lib/algorithms/graphVersions';
import { RoadGraph, isEdgeAllowedForProfile } from '@/lib/data/buildGraph';
import { haversineDistanceMeters } from '@/lib/data/geo';

export interface FairnessReport {
  isFair: boolean;
  hasObjectiveMismatch: boolean;
  warnings: string[];
  objectiveSummary: string;
}

export interface ComparisonEntry {
  algorithm: GraphAlgorithmId;
  name: string;
  shortName: string;
  run: GraphRun;
  costValue: number;
  optimalityGapPercent: number | null;
  peakActiveFrontierEstimate: number | null;
  supportsTargetObjective: boolean;
  isOptimalForObjective: boolean;
}

export interface ComparisonSuiteResult {
  costMode: GraphCostMode;
  profile: TravelProfile;
  recordingLevel: RecordingLevel;
  startNode: number;
  endNode: number;
  optimalBaselineCost: number | null;
  fairness: FairnessReport;
  entries: ComparisonEntry[];
}

/**
 * Validates whether comparing multiple algorithms under the given objective
 * represents an apples-to-apples comparison, warning on weighted vs unweighted mismatches.
 */
export function validateComparisonFairness(
  algorithms: UnifiedAlgorithmId[],
  costMode: GraphCostMode | 'unweighted' | 'weighted_terrain',
  graphType: 'road_graph' | 'grid' = 'road_graph',
  allowDiagonal: boolean = false
): FairnessReport {
  const warnings: string[] = [];
  let unweightedCount = 0;
  let weightedCount = 0;
  let nonOptimalCount = 0;
  let heuristicBoundedCount = 0;

  const targetCostModel =
    costMode === 'shortest'
      ? 'shortest_distance'
      : costMode === 'fastest'
      ? 'fastest_time'
      : costMode;

  for (const id of algorithms) {
    const cap = ALGORITHM_REGISTRY[id];
    if (!cap) continue;

    if (!cap.supportedGraphTypes.includes(graphType)) {
      warnings.push(
        `${cap.name} is not designed for ${graphType === 'road_graph' ? 'road networks' : 'grid graphs'}.`
      );
    }

    if (cap.supportsWeights) {
      weightedCount++;
    } else {
      unweightedCount++;
    }

    if (cap.optimalityGuarantee === 'non_optimal') {
      nonOptimalCount++;
    } else if (cap.optimalityGuarantee === 'bounded_suboptimal') {
      heuristicBoundedCount++;
    } else if (!isAlgorithmOptimalFor(id, targetCostModel, allowDiagonal)) {
      warnings.push(
        `${cap.name} optimizes edge hop count rather than ${costMode === 'fastest' ? 'travel time' : 'edge weights'}.`
      );
    }
  }

  const hasObjectiveMismatch = unweightedCount > 0 && weightedCount > 0;
  if (hasObjectiveMismatch) {
    warnings.unshift(
      'Mixed objective comparison: weighted shortest-path algorithms (e.g. A*, Dijkstra) minimize metric distance or travel time, whereas unweighted algorithms (BFS, Bi-BFS, DFS) ignore edge weights and speed limits.'
    );
  }

  if (nonOptimalCount > 0 && weightedCount > 0) {
    warnings.push(
      'Selection includes non-optimal heuristic/traversal algorithms (DFS or Greedy Best-First) alongside exact solvers; inspect optimality gaps carefully.'
    );
  }

  if (heuristicBoundedCount > 0) {
    warnings.push(
      'Weighted A* trades strict optimality for speed (cost bounded within w × optimal).'
    );
  }

  const objectiveSummary =
    costMode === 'fastest'
      ? 'Objective: Minimum Travel Time (meters / effective speed)'
      : costMode === 'shortest'
      ? 'Objective: Shortest Physical Distance (meters)'
      : `Objective: ${costMode}`;

  return {
    isFair: warnings.length === 0,
    hasObjectiveMismatch,
    warnings,
    objectiveSummary,
  };
}

/**
 * Estimates peak frontier queue occupancy from recorded exploration events
 * (kind=1 discovered edges minus kind=0 settled edges). Returns null if recording was disabled/compact.
 */
export function estimateFrontierPeakFromEvents(
  run: GraphRun,
  recordingLevel: RecordingLevel
): number | null {
  if (recordingLevel !== 'full' || run.kinds.length === 0) return null;
  let active = 0;
  let peak = 0;
  for (let i = 0; i < run.kinds.length; i++) {
    if (run.kinds[i] === 1) {
      active++;
      if (active > peak) peak = active;
    } else {
      if (active > 0) active--;
    }
  }
  return peak;
}

/**
 * Picks a deterministic pair of reachable nodes with significant geographic separation
 * on the graph's primary navigable component for instant comparison/benchmark demos.
 */
export function pickDeterministicReachablePair(
  graph: RoadGraph,
  profile: TravelProfile = 'driving',
  seed: number = 1
): { startNode: number; endNode: number } | null {
  if (!graph || graph.nodeCount < 2) return null;

  const targetComp = graph.largestComponentId ?? 0;
  const hasComp = graph.componentIds && graph.componentIds.length === graph.nodeCount;
  const hasFlags = graph.edgeFlags && graph.edgeFlags.length === graph.edgeCount;

  const candidates: number[] = [];
  for (let u = 0; u < graph.nodeCount; u++) {
    if (hasComp && graph.componentIds[u] !== targetComp) continue;
    const degStart = graph.offsets[u];
    const degEnd = graph.offsets[u + 1];
    let navigable = false;
    for (let e = degStart; e < degEnd; e++) {
      const eid = graph.edgeIds[e];
      if (!hasFlags || isEdgeAllowedForProfile(graph.edgeFlags[eid], profile)) {
        navigable = true;
        break;
      }
    }
    if (navigable) candidates.push(u);
  }

  if (candidates.length < 2) return null;

  const rand = mulberry32(seed);
  const startNode = candidates[Math.floor(rand() * candidates.length)];

  // Choose an end candidate among the farthest quantiles from a small sample so routes traverse multiple edges
  let bestNode = candidates[(candidates.indexOf(startNode) + Math.floor(candidates.length / 2)) % candidates.length];
  let bestDist = -1;
  const sampleCount = Math.min(24, candidates.length);
  for (let s = 0; s < sampleCount; s++) {
    const candidate = candidates[Math.floor(rand() * candidates.length)];
    if (candidate === startNode) continue;
    const d = haversineDistanceMeters(
      graph.nodeLats[startNode],
      graph.nodeLngs[startNode],
      graph.nodeLats[candidate],
      graph.nodeLngs[candidate]
    );
    if (d > bestDist) {
      bestDist = d;
      bestNode = candidate;
    }
  }

  return startNode !== bestNode ? { startNode, endNode: bestNode } : null;
}

function getRunCost(run: GraphRun, mode: GraphCostMode): number {
  if (!run.found) return Infinity;
  return mode === 'fastest' ? run.travelTimeSeconds : run.distanceMeters;
}

/**
 * Executes multiple compatible algorithms against the exact same immutable graph,
 * endpoints, cost model, profile, and optional simulated scenario overlay.
 */
export function compareRoadAlgorithms(
  graph: RoadGraph,
  algorithms: GraphAlgorithmId[],
  startNode: number,
  endNode: number,
  costMode: GraphCostMode = 'shortest',
  profile: TravelProfile = 'driving',
  recordingLevel: RecordingLevel = 'full',
  overlay: ScenarioOverlay | null = null
): ComparisonSuiteResult {
  const uniqueAlgos = Array.from(new Set(algorithms));
  const fairness = validateComparisonFairness(uniqueAlgos, costMode, 'road_graph');

  const runs: Array<{ algo: GraphAlgorithmId; run: GraphRun }> = uniqueAlgos.map((algo) => {
    const run = overlay
      ? algo === 'dijkstra'
        ? runDijkstraWithOverlay(graph, startNode, endNode, overlay, costMode, profile, recordingLevel)
        : runGraphAlgorithm(algo, graph, startNode, endNode, costMode, profile, recordingLevel)
      : runGraphAlgorithm(algo, graph, startNode, endNode, costMode, profile, recordingLevel);
    return { algo, run };
  });

  // Obtain exact optimal cost baseline via Dijkstra (reuse if already run)
  const existingDij = runs.find(
    (r) => r.algo === 'dijkstra' || r.algo === 'bidirectional_dijkstra' || r.algo === 'astar'
  );
  const baselineRun = overlay
    ? runDijkstraWithOverlay(graph, startNode, endNode, overlay, costMode, profile, 'none')
    : existingDij
    ? existingDij.run
    : runGraphDijkstra(graph, startNode, endNode, costMode, profile, 'none');

  const optimalBaselineCost =
    baselineRun.found && Number.isFinite(getRunCost(baselineRun, costMode))
      ? getRunCost(baselineRun, costMode)
      : null;

  const entries: ComparisonEntry[] = runs.map(({ algo, run }) => {
    const cap = ALGORITHM_REGISTRY[algo];
    const costValue = getRunCost(run, costMode);
    let optimalityGapPercent: number | null = null;

    if (
      run.found &&
      optimalBaselineCost !== null &&
      optimalBaselineCost > 0 &&
      Number.isFinite(costValue)
    ) {
      const rawGap = ((costValue - optimalBaselineCost) / optimalBaselineCost) * 100;
      optimalityGapPercent = Math.abs(rawGap) < 1e-6 ? 0 : Number(rawGap.toFixed(3));
    }

    const targetCostModel =
      costMode === 'shortest' ? 'shortest_distance' : 'fastest_time';

    return {
      algorithm: algo,
      name: cap?.name ?? algo,
      shortName: cap?.shortName ?? algo,
      run,
      costValue,
      optimalityGapPercent,
      peakActiveFrontierEstimate: estimateFrontierPeakFromEvents(run, recordingLevel),
      supportsTargetObjective: cap ? cap.supportedCostModels.includes(targetCostModel) : false,
      isOptimalForObjective: cap ? isAlgorithmOptimalFor(algo, targetCostModel) : false,
    };
  });

  return {
    costMode,
    profile,
    recordingLevel,
    startNode,
    endNode,
    optimalBaselineCost,
    fairness,
    entries,
  };
}
