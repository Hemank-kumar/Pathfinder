import { RecordingLevel, TravelProfile } from '@/domain/types';
import {
  RoadGraph,
  areNodesReachableUndirected,
  getEdgeSpeedForProfile,
  isEdgeAllowedForProfile,
} from '@/lib/data/buildGraph';
import { PriorityQueue } from '@/lib/utils/priorityQueue';
import {
  EventCollector,
  GraphCostMode,
  GraphRun,
} from '@/lib/algorithms/graphVersions/types';
import {
  createEmptyGraphRun,
  createTrivialGraphRun,
  getNeighborEdgesForProfile,
  isValidGraphQuery,
  nowMs,
  reconstructGraphPath,
  resolveEdgeCost,
} from '@/lib/algorithms/graphVersions/graphShared';
import {
  EdgeCostUpdate,
  GraphLPAStarSolver,
} from '@/lib/algorithms/incremental/lpaStar';
import { GraphDStarLiteSolver } from '@/lib/algorithms/incremental/dStarLite';

export type ScenarioEventType =
  | 'close_road'
  | 'reopen_road'
  | 'congestion'
  | 'construction'
  | 'speed_override'
  | 'cost_multiplier';

export interface ScheduledScenarioEvent {
  id: string;
  atSeconds: number;
  type: ScenarioEventType;
  edgeIds: number[];
  /** Applied for speed_override / congestion / construction (multiplier in (0, 2]) */
  speedMultiplier?: number;
  /** Applied for cost_multiplier / construction penalties (>= 0.1) */
  costMultiplier?: number;
  label?: string;
}

/**
 * Immutable overlay describing simulated road closures, congestion, construction,
 * and speed/cost overrides without mutating the underlying RoadGraph.
 */
export interface ScenarioOverlay {
  id: string;
  name: string;
  seed: number;
  /** Explicit flag ensuring simulated traffic/speeds are never confused with live traffic */
  isSimulated: true;
  closedEdges: Set<number>;
  edgeSpeedMultipliers: Map<number, number>;
  edgeCostMultipliers: Map<number, number>;
  scheduledEvents: ScheduledScenarioEvent[];
}

export interface RandomScenarioOptions {
  name?: string;
  closureRatio?: number;
  congestionRatio?: number;
  constructionRatio?: number;
  congestionSpeedMultiplier?: number;
  constructionCostMultiplier?: number;
  includeScheduledEvents?: boolean;
}

export interface OverlayEdgeMetrics {
  cost: number;
  distanceMeters: number;
  travelTimeSeconds: number;
}

export interface ReplanningComparisonResult {
  isSimulated: true;
  mode: GraphCostMode;
  profile: TravelProfile;
  changedEdgeIds: number[];
  originalRoute: GraphRun;
  updatedRoute: GraphRun;
  additionalDistanceMeters: number;
  estimatedDelaySeconds: number;
  fullRecompute: {
    run: GraphRun;
    runtimeMs: number;
    visitedNodes: number;
  };
  lpaStar: {
    run: GraphRun;
    runtimeMs: number;
    expandedNodes: number;
  };
  dStarLite: {
    run: GraphRun;
    runtimeMs: number;
    expandedNodes: number;
  };
}

/**
 * Deterministic 32-bit PRNG (Mulberry32) for reproducible scenarios.
 */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createEmptyScenarioOverlay(
  id: string = 'empty-scenario',
  name: string = 'Baseline (No Simulated Delays)',
  seed: number = 0
): ScenarioOverlay {
  return {
    id,
    name,
    seed,
    isSimulated: true,
    closedEdges: new Set<number>(),
    edgeSpeedMultipliers: new Map<number, number>(),
    edgeCostMultipliers: new Map<number, number>(),
    scheduledEvents: [],
  };
}

export function cloneScenarioOverlay(overlay: ScenarioOverlay): ScenarioOverlay {
  return {
    id: overlay.id,
    name: overlay.name,
    seed: overlay.seed,
    isSimulated: true,
    closedEdges: new Set(overlay.closedEdges),
    edgeSpeedMultipliers: new Map(overlay.edgeSpeedMultipliers),
    edgeCostMultipliers: new Map(overlay.edgeCostMultipliers),
    scheduledEvents: overlay.scheduledEvents.map((ev) => ({
      ...ev,
      edgeIds: [...ev.edgeIds],
    })),
  };
}

export function withClosedEdges(
  overlay: ScenarioOverlay,
  edgeIds: number[]
): ScenarioOverlay {
  const next = cloneScenarioOverlay(overlay);
  for (const eid of edgeIds) {
    if (Number.isInteger(eid) && eid >= 0) {
      next.closedEdges.add(eid);
    }
  }
  return next;
}

export function withReopenedEdges(
  overlay: ScenarioOverlay,
  edgeIds: number[]
): ScenarioOverlay {
  const next = cloneScenarioOverlay(overlay);
  for (const eid of edgeIds) {
    next.closedEdges.delete(eid);
  }
  return next;
}

export function withEdgeSpeedMultipliers(
  overlay: ScenarioOverlay,
  updates: Array<{ edgeId: number; multiplier: number }>
): ScenarioOverlay {
  const next = cloneScenarioOverlay(overlay);
  for (const { edgeId, multiplier } of updates) {
    if (!Number.isInteger(edgeId) || edgeId < 0) continue;
    if (!Number.isFinite(multiplier) || multiplier <= 0) {
      next.closedEdges.add(edgeId);
      continue;
    }
    if (Math.abs(multiplier - 1) < 1e-9) {
      next.edgeSpeedMultipliers.delete(edgeId);
    } else {
      next.edgeSpeedMultipliers.set(edgeId, multiplier);
    }
  }
  return next;
}

export function withEdgeCostMultipliers(
  overlay: ScenarioOverlay,
  updates: Array<{ edgeId: number; multiplier: number }>
): ScenarioOverlay {
  const next = cloneScenarioOverlay(overlay);
  for (const { edgeId, multiplier } of updates) {
    if (!Number.isInteger(edgeId) || edgeId < 0) continue;
    if (!Number.isFinite(multiplier)) {
      next.closedEdges.add(edgeId);
      continue;
    }
    if (multiplier <= 0) {
      throw new Error(`Invalid cost multiplier ${multiplier} for edge ${edgeId}`);
    }
    if (Math.abs(multiplier - 1) < 1e-9) {
      next.edgeCostMultipliers.delete(edgeId);
    } else {
      next.edgeCostMultipliers.set(edgeId, multiplier);
    }
  }
  return next;
}

/**
 * Applies all scheduled events with `atSeconds <= timeSeconds` in chronological order,
 * producing a new immutable ScenarioOverlay snapshot.
 */
export function applyScheduledEventsUpToTime(
  overlay: ScenarioOverlay,
  timeSeconds: number
): ScenarioOverlay {
  const next = cloneScenarioOverlay(overlay);
  const due = next.scheduledEvents
    .filter((ev) => ev.atSeconds <= timeSeconds)
    .sort((a, b) => a.atSeconds - b.atSeconds);

  for (const ev of due) {
    for (const eid of ev.edgeIds) {
      if (!Number.isInteger(eid) || eid < 0) continue;
      switch (ev.type) {
        case 'close_road':
          next.closedEdges.add(eid);
          break;
        case 'reopen_road':
          next.closedEdges.delete(eid);
          break;
        case 'congestion':
        case 'speed_override': {
          const mult = ev.speedMultiplier ?? 0.35;
          if (!Number.isFinite(mult) || mult <= 0) {
            next.closedEdges.add(eid);
          } else {
            next.edgeSpeedMultipliers.set(eid, mult);
          }
          break;
        }
        case 'construction': {
          const speedMult = ev.speedMultiplier ?? 0.5;
          const costMult = ev.costMultiplier ?? 1.75;
          if (Number.isFinite(speedMult) && speedMult > 0) {
            next.edgeSpeedMultipliers.set(eid, speedMult);
          }
          if (Number.isFinite(costMult) && costMult > 0) {
            next.edgeCostMultipliers.set(eid, costMult);
          }
          break;
        }
        case 'cost_multiplier': {
          const mult = ev.costMultiplier ?? 2.0;
          if (!Number.isFinite(mult) || mult <= 0) {
            next.closedEdges.add(eid);
          } else {
            next.edgeCostMultipliers.set(eid, mult);
          }
          break;
        }
      }
    }
  }

  return next;
}

/**
 * Generates a reproducible simulated traffic/disruption overlay from a random seed.
 * Clearly tagged `isSimulated: true`.
 */
export function generateRandomTrafficScenario(
  graph: RoadGraph,
  seed: number,
  options: RandomScenarioOptions = {}
): ScenarioOverlay {
  const rand = mulberry32(seed);
  const closureRatio = Math.max(0, Math.min(0.5, options.closureRatio ?? 0.03));
  const congestionRatio = Math.max(0, Math.min(0.75, options.congestionRatio ?? 0.15));
  const constructionRatio = Math.max(0, Math.min(0.5, options.constructionRatio ?? 0.05));
  const congestionSpeedMult = Math.max(0.05, Math.min(1, options.congestionSpeedMultiplier ?? 0.35));
  const constructionCostMult = Math.max(1, options.constructionCostMultiplier ?? 2.0);

  const closedEdges = new Set<number>();
  const edgeSpeedMultipliers = new Map<number, number>();
  const edgeCostMultipliers = new Map<number, number>();

  for (let eid = 0; eid < graph.edgeCount; eid++) {
    const r = rand();
    if (r < closureRatio) {
      closedEdges.add(eid);
    } else if (r < closureRatio + congestionRatio) {
      // Slight deterministic jitter around base congestion multiplier
      const mult = Math.max(0.1, congestionSpeedMult * (0.8 + rand() * 0.4));
      edgeSpeedMultipliers.set(eid, Number(mult.toFixed(3)));
    } else if (r < closureRatio + congestionRatio + constructionRatio) {
      edgeSpeedMultipliers.set(eid, 0.5);
      edgeCostMultipliers.set(eid, constructionCostMult);
    }
  }

  const scheduledEvents: ScheduledScenarioEvent[] = [];
  if (options.includeScheduledEvents && graph.edgeCount > 0) {
    const sampleA = Math.floor(rand() * graph.edgeCount);
    const sampleB = Math.floor(rand() * graph.edgeCount);
    scheduledEvents.push(
      {
        id: `sim-ev-${seed}-1`,
        atSeconds: 60,
        type: 'congestion',
        edgeIds: [sampleA],
        speedMultiplier: 0.25,
        label: 'Simulated rush-hour bottleneck',
      },
      {
        id: `sim-ev-${seed}-2`,
        atSeconds: 180,
        type: 'close_road',
        edgeIds: [sampleB],
        label: 'Simulated temporary lane closure',
      }
    );
  }

  return {
    id: `sim-scenario-${seed}`,
    name: options.name ?? `Simulated Traffic Scenario (Seed ${seed})`,
    seed,
    isSimulated: true,
    closedEdges,
    edgeSpeedMultipliers,
    edgeCostMultipliers,
    scheduledEvents,
  };
}

/**
 * Resolves effective edge traversal cost and physical metrics under a ScenarioOverlay
 * without modifying the immutable RoadGraph.
 */
export function resolveOverlayEdgeMetrics(
  graph: RoadGraph,
  edgeId: number,
  overlay: ScenarioOverlay | null | undefined,
  mode: GraphCostMode,
  profile: TravelProfile
): OverlayEdgeMetrics {
  const hasFlags = graph.edgeFlags && graph.edgeFlags.length === graph.edgeCount;
  if (hasFlags && !isEdgeAllowedForProfile(graph.edgeFlags[edgeId], profile)) {
    return { cost: Infinity, distanceMeters: Infinity, travelTimeSeconds: Infinity };
  }
  if (overlay?.closedEdges.has(edgeId)) {
    return { cost: Infinity, distanceMeters: Infinity, travelTimeSeconds: Infinity };
  }

  const length = graph.edgeLengths[edgeId];
  const baseSpeed =
    graph.edgeHighwayCodes && graph.edgeHighwayCodes.length === graph.edgeCount
      ? getEdgeSpeedForProfile(graph, edgeId, profile)
      : graph.edgeSpeeds[edgeId];

  const speedMult = overlay?.edgeSpeedMultipliers.get(edgeId) ?? 1;
  const costMult = overlay?.edgeCostMultipliers.get(edgeId) ?? 1;
  const effectiveSpeed = Math.max(0.1, baseSpeed * speedMult);

  const baseCost = resolveEdgeCost(length, effectiveSpeed, mode);
  const effectiveCost = baseCost * costMult;
  const travelTimeSeconds = length / effectiveSpeed;

  return {
    cost: effectiveCost,
    distanceMeters: length,
    travelTimeSeconds,
  };
}

/**
 * Computes EdgeCostUpdate[] representing the exact edge differences between
 * two overlays (or base graph vs overlay when prevOverlay is null).
 */
export function computeOverlayEdgeCostUpdates(
  graph: RoadGraph,
  prevOverlay: ScenarioOverlay | null | undefined,
  nextOverlay: ScenarioOverlay | null | undefined,
  mode: GraphCostMode,
  profile: TravelProfile
): EdgeCostUpdate[] {
  const candidateEdges = new Set<number>();

  if (prevOverlay) {
    prevOverlay.closedEdges.forEach((eid) => candidateEdges.add(eid));
    prevOverlay.edgeSpeedMultipliers.forEach((_, eid) => candidateEdges.add(eid));
    prevOverlay.edgeCostMultipliers.forEach((_, eid) => candidateEdges.add(eid));
  }
  if (nextOverlay) {
    nextOverlay.closedEdges.forEach((eid) => candidateEdges.add(eid));
    nextOverlay.edgeSpeedMultipliers.forEach((_, eid) => candidateEdges.add(eid));
    nextOverlay.edgeCostMultipliers.forEach((_, eid) => candidateEdges.add(eid));
  }

  const updates: EdgeCostUpdate[] = [];
  candidateEdges.forEach((eid) => {
    if (eid < 0 || eid >= graph.edgeCount) return;
    const prevCost = resolveOverlayEdgeMetrics(graph, eid, prevOverlay, mode, profile).cost;
    const nextCost = resolveOverlayEdgeMetrics(graph, eid, nextOverlay, mode, profile).cost;
    if (prevCost === nextCost) return;
    if (Number.isFinite(prevCost) && Number.isFinite(nextCost) && Math.abs(prevCost - nextCost) <= 1e-10) {
      return;
    }
    updates.push({ edgeId: eid, newCost: nextCost });
  });

  updates.sort((a, b) => a.edgeId - b.edgeId);
  return updates;
}

/**
 * Computes exact Dijkstra shortest path against an immutable ScenarioOverlay.
 */
export function runDijkstraWithOverlay(
  graph: RoadGraph,
  startNode: number,
  endNode: number,
  overlay: ScenarioOverlay | null | undefined,
  mode: GraphCostMode = 'shortest',
  profile: TravelProfile = 'driving',
  recordingLevel: RecordingLevel = 'full'
): GraphRun {
  const startTime = nowMs();

  if (!isValidGraphQuery(graph, startNode, endNode)) {
    return createEmptyGraphRun(mode, nowMs() - startTime, profile);
  }
  if (startNode === endNode) {
    return createTrivialGraphRun(startNode, mode, startTime, profile);
  }
  if (
    graph.componentIds &&
    graph.componentIds.length === graph.nodeCount &&
    !areNodesReachableUndirected(graph, startNode, endNode)
  ) {
    return createEmptyGraphRun(mode, nowMs() - startTime, profile);
  }

  const n = graph.nodeCount;
  const dist = new Float64Array(n).fill(Infinity);
  const visited = new Uint8Array(n);
  const exploredMask = new Uint8Array(graph.edgeCount);
  const parentNode = new Int32Array(n).fill(-1);
  const parentEdge = new Int32Array(n).fill(-1);

  const pq = new PriorityQueue<number>(
    (a, b) => a.priority - b.priority || a.tieBreak - b.tieBreak
  );
  const collector = new EventCollector(
    Math.min(100000, Math.max(1024, graph.edgeCount * 2)),
    recordingLevel
  );

  let visitedNodeCount = 0;
  let exploredEdgeCount = 0;
  let found = false;

  dist[startNode] = 0;
  pq.push(startNode, 0, startNode);

  while (!pq.isEmpty()) {
    const u = pq.pop();
    if (u === undefined || visited[u]) continue;
    visited[u] = 1;
    visitedNodeCount++;

    if (parentEdge[u] !== -1) {
      collector.record(parentEdge[u], parentNode[u], u, 0);
    }

    if (u === endNode) {
      found = true;
      break;
    }

    getNeighborEdgesForProfile(graph, u, profile, (v, edgeId) => {
      if (visited[v]) return;

      const metrics = resolveOverlayEdgeMetrics(graph, edgeId, overlay, mode, profile);
      if (!Number.isFinite(metrics.cost)) return;

      if (!exploredMask[edgeId]) {
        exploredMask[edgeId] = 1;
        exploredEdgeCount++;
      }

      const newDist = dist[u] + metrics.cost;
      if (newDist < dist[v]) {
        dist[v] = newDist;
        parentNode[v] = u;
        parentEdge[v] = edgeId;
        pq.push(v, newDist, v);
        collector.record(edgeId, u, v, 1);
      }
    });
  }

  const finished = collector.finish();
  if (!found) {
    return {
      ...finished,
      pathNodes: new Int32Array(0),
      pathEdges: new Int32Array(0),
      found: false,
      visitedNodeCount,
      exploredEdgeCount,
      distanceMeters: 0,
      travelTimeSeconds: 0,
      runtimeMs: nowMs() - startTime,
      mode,
      profile,
    };
  }

  // Reconstruct distance and travel-time using effective overlay speeds
  const recon = reconstructGraphPath(graph, startNode, endNode, parentNode, parentEdge, profile);
  let effectiveTimeSeconds = 0;
  for (let i = 0; i < recon.pathEdges.length; i++) {
    const m = resolveOverlayEdgeMetrics(graph, recon.pathEdges[i], overlay, mode, profile);
    effectiveTimeSeconds += Number.isFinite(m.travelTimeSeconds) ? m.travelTimeSeconds : 0;
  }

  return {
    ...finished,
    pathNodes: recon.pathNodes,
    pathEdges: recon.pathEdges,
    found: true,
    visitedNodeCount,
    exploredEdgeCount,
    distanceMeters: recon.distanceMeters,
    travelTimeSeconds: effectiveTimeSeconds,
    runtimeMs: nowMs() - startTime,
    mode,
    profile,
  };
}

/**
 * Compares full Dijkstra recomputation against incremental LPA* and D* Lite replanning
 * when transitioning from `initialOverlay` to `updatedOverlay` without mutating `graph`.
 */
export function compareFullVsIncrementalReplanning(
  graph: RoadGraph,
  startNode: number,
  endNode: number,
  initialOverlay: ScenarioOverlay | null | undefined,
  updatedOverlay: ScenarioOverlay | null | undefined,
  mode: GraphCostMode = 'fastest',
  profile: TravelProfile = 'driving',
  recordingLevel: RecordingLevel = 'compact'
): ReplanningComparisonResult {
  // 1. Baseline original route + initialize LPA* & D* Lite on initial overlay
  const initialUpdates = computeOverlayEdgeCostUpdates(graph, null, initialOverlay, mode, profile);

  const lpaSolver = new GraphLPAStarSolver(graph, startNode, endNode, mode, profile);
  const dStarSolver = new GraphDStarLiteSolver(graph, startNode, endNode, mode, profile);
  if (initialUpdates.length > 0) {
    lpaSolver.applyEdgeUpdates(initialUpdates);
    dStarSolver.applyEdgeUpdates(initialUpdates);
  }
  lpaSolver.computeShortestPath('none');
  dStarSolver.computeShortestPath('none');

  const originalRoute = runDijkstraWithOverlay(
    graph,
    startNode,
    endNode,
    initialOverlay,
    mode,
    profile,
    recordingLevel
  );

  // 2. Apply scenario delta to incremental solvers and run full recompute
  const deltaUpdates = computeOverlayEdgeCostUpdates(
    graph,
    initialOverlay,
    updatedOverlay,
    mode,
    profile
  );

  const fullStart = nowMs();
  const fullRun = runDijkstraWithOverlay(
    graph,
    startNode,
    endNode,
    updatedOverlay,
    mode,
    profile,
    recordingLevel
  );
  const fullElapsed = nowMs() - fullStart;

  const lpaStart = nowMs();
  lpaSolver.applyEdgeUpdates(deltaUpdates);
  const lpaRes = lpaSolver.computeShortestPath(recordingLevel);
  const lpaElapsed = nowMs() - lpaStart;

  const dStarStart = nowMs();
  dStarSolver.applyEdgeUpdates(deltaUpdates);
  const dStarRes = dStarSolver.computeShortestPath(recordingLevel);
  const dStarElapsed = nowMs() - dStarStart;

  const additionalDistanceMeters =
    originalRoute.found && fullRun.found
      ? fullRun.distanceMeters - originalRoute.distanceMeters
      : 0;
  const estimatedDelaySeconds =
    originalRoute.found && fullRun.found
      ? fullRun.travelTimeSeconds - originalRoute.travelTimeSeconds
      : 0;

  return {
    isSimulated: true,
    mode,
    profile,
    changedEdgeIds: deltaUpdates.map((u) => u.edgeId),
    originalRoute,
    updatedRoute: fullRun,
    additionalDistanceMeters,
    estimatedDelaySeconds,
    fullRecompute: {
      run: fullRun,
      runtimeMs: fullElapsed,
      visitedNodes: fullRun.visitedNodeCount,
    },
    lpaStar: {
      run: lpaRes.run,
      runtimeMs: lpaElapsed,
      expandedNodes: lpaRes.expandedNodes,
    },
    dStarLite: {
      run: dStarRes.run,
      runtimeMs: dStarElapsed,
      expandedNodes: dStarRes.expandedNodes,
    },
  };
}
