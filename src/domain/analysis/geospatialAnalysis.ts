import { TravelProfile } from '@/domain/types';
import {
  AlternativeRoute,
  GraphCostMode,
  GraphRun,
  runGraphDijkstra,
  runGraphYensKShortest,
} from '@/lib/algorithms/graphVersions';
import {
  getNeighborEdgesForProfile,
  reconstructGraphPath,
  resolveEdgeCost,
} from '@/lib/algorithms/graphVersions/graphShared';
import {
  EDGE_FLAG_BRIDGE,
  EDGE_FLAG_ONEWAY,
  EDGE_FLAG_ROUNDABOUT,
  EDGE_FLAG_TUNNEL,
  HIGHWAY_TYPES,
  RoadGraph,
  getEdgeSpeedForProfile,
  isEdgeAllowedForProfile,
} from '@/lib/data/buildGraph';
import { PriorityQueue } from '@/lib/utils/priorityQueue';

export const MAX_WAYPOINTS = 12;
export const MAX_MATRIX_NODES = 16;
export const MAX_EXACT_TSP_STOPS = 10;
export const MAX_HEURISTIC_TSP_STOPS = 16;

export interface HighwayStat {
  highway: string;
  edgeCount: number;
  totalLengthKm: number;
}

export interface NetworkStatistics {
  nodeCount: number;
  edgeCount: number;
  oneWayEdgeCount: number;
  roundaboutEdgeCount: number;
  bridgeEdgeCount: number;
  tunnelEdgeCount: number;
  componentCount: number;
  largestComponentId: number;
  largestComponentSize: number;
  largestComponentSharePercent: number;
  totalLengthKm: number;
  averageSpeedKmh: number;
  turnRestrictionCount: number;
  highwayBreakdown: HighwayStat[];
}

export interface RouteLeg {
  fromNode: number;
  toNode: number;
  distanceMeters: number;
  travelTimeSeconds: number;
  pathNodes: Int32Array;
  pathEdges: Int32Array;
}

export interface MultiWaypointRouteResult {
  found: boolean;
  stops: number[];
  legs: RouteLeg[];
  pathNodes: Int32Array;
  pathEdges: Int32Array;
  totalDistanceMeters: number;
  totalTravelTimeSeconds: number;
  runtimeMs: number;
}

export interface AlternativeRouteSummary extends AlternativeRoute {
  index: number;
  overlapPercentWithPrimary: number;
}

export interface AlternativeRoutesResult {
  found: boolean;
  routes: AlternativeRouteSummary[];
  runtimeMs: number;
}

export interface DistanceTimeMatrixResult {
  nodes: number[];
  mode: GraphCostMode;
  profile: TravelProfile;
  distanceMeters: number[][];
  travelTimeSeconds: number[][];
  costMatrix: number[][];
  reachable: boolean[][];
  runtimeMs: number;
}

export interface IsochroneResult {
  originNode: number;
  metric: 'time' | 'distance';
  profile: TravelProfile;
  cutoffs: number[]; // sorted ascending (seconds or meters)
  /** bucketIndex per node (-1 if unreachable within max cutoff) */
  nodeBuckets: Int32Array;
  /** bucketIndex per edge (-1 if destination unreachable within max cutoff) */
  edgeBuckets: Int32Array;
  nodeCosts: Float64Array;
  reachableCountsByBucket: number[];
  coveragePercentByBucket: number[];
  runtimeMs: number;
}

export type TspMethod = 'held_karp' | 'nearest_neighbor_2opt';

export interface TspExperimentResult {
  method: TspMethod;
  isExact: boolean;
  guaranteeLabel: string;
  roundTrip: boolean;
  found: boolean;
  stops: number[];
  orderedStopIndices: number[];
  orderedStops: number[];
  pathNodes: Int32Array;
  pathEdges: Int32Array;
  totalDistanceMeters: number;
  totalTravelTimeSeconds: number;
  totalCost: number;
  matrix: DistanceTimeMatrixResult;
  runtimeMs: number;
}

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

/**
 * Computes structural topology, component distribution, and highway statistics on RoadGraph.
 */
export function computeNetworkStatistics(graph: RoadGraph): NetworkStatistics {
  let oneWayEdgeCount = 0;
  let roundaboutEdgeCount = 0;
  let bridgeEdgeCount = 0;
  let tunnelEdgeCount = 0;
  let totalLengthMeters = 0;
  let speedSum = 0;
  let speedCount = 0;

  const hwCounts = new Map<string, { count: number; lengthMeters: number }>();

  for (let eid = 0; eid < graph.edgeCount; eid++) {
    const len = graph.edgeLengths[eid];
    if (Number.isFinite(len) && len >= 0) totalLengthMeters += len;

    const spd = graph.edgeSpeeds[eid];
    if (Number.isFinite(spd) && spd > 0) {
      speedSum += spd;
      speedCount++;
    }

    if (graph.edgeFlags && graph.edgeFlags.length === graph.edgeCount) {
      const f = graph.edgeFlags[eid];
      if ((f & EDGE_FLAG_ONEWAY) !== 0) oneWayEdgeCount++;
      if ((f & EDGE_FLAG_ROUNDABOUT) !== 0) roundaboutEdgeCount++;
      if ((f & EDGE_FLAG_BRIDGE) !== 0) bridgeEdgeCount++;
      if ((f & EDGE_FLAG_TUNNEL) !== 0) tunnelEdgeCount++;
    }

    const hwCode =
      graph.edgeHighwayCodes && graph.edgeHighwayCodes.length === graph.edgeCount
        ? graph.edgeHighwayCodes[eid]
        : HIGHWAY_TYPES.length - 1;
    const hwName = HIGHWAY_TYPES[hwCode] ?? 'other';
    const cur = hwCounts.get(hwName) ?? { count: 0, lengthMeters: 0 };
    cur.count += 1;
    cur.lengthMeters += Number.isFinite(len) ? len : 0;
    hwCounts.set(hwName, cur);
  }

  const highwayBreakdown: HighwayStat[] = Array.from(hwCounts.entries())
    .map(([highway, stat]) => ({
      highway,
      edgeCount: stat.count,
      totalLengthKm: Number((stat.lengthMeters / 1000).toFixed(3)),
    }))
    .sort((a, b) => b.edgeCount - a.edgeCount);

  const lccSize =
    graph.componentSizes && graph.componentSizes.length > graph.largestComponentId
      ? graph.componentSizes[graph.largestComponentId]
      : graph.nodeCount;
  const lccShare =
    graph.nodeCount > 0 ? Number(((lccSize / graph.nodeCount) * 100).toFixed(1)) : 0;

  return {
    nodeCount: graph.nodeCount,
    edgeCount: graph.edgeCount,
    oneWayEdgeCount,
    roundaboutEdgeCount,
    bridgeEdgeCount,
    tunnelEdgeCount,
    componentCount: graph.componentCount,
    largestComponentId: graph.largestComponentId,
    largestComponentSize: lccSize,
    largestComponentSharePercent: lccShare,
    totalLengthKm: Number((totalLengthMeters / 1000).toFixed(3)),
    averageSpeedKmh:
      speedCount > 0 ? Number(((speedSum / speedCount) * 3.6).toFixed(1)) : 0,
    turnRestrictionCount: graph.turnRestrictions.length,
    highwayBreakdown,
  };
}

/**
 * Computes an ordered multi-waypoint route [stop_0 -> stop_1 -> ... -> stop_k] using exact Dijkstra legs.
 */
export function computeMultiWaypointRoute(
  graph: RoadGraph,
  stops: number[],
  mode: GraphCostMode = 'fastest',
  profile: TravelProfile = 'driving'
): MultiWaypointRouteResult {
  const t0 = nowMs();
  if (stops.length < 2 || stops.length > MAX_WAYPOINTS + 2) {
    throw new Error(
      `Multi-waypoint routing requires between 2 and ${MAX_WAYPOINTS + 2} stops (received ${stops.length}).`
    );
  }

  const legs: RouteLeg[] = [];
  const mergedNodes: number[] = [];
  const mergedEdges: number[] = [];
  let totalDistance = 0;
  let totalTime = 0;

  for (let i = 0; i < stops.length - 1; i++) {
    const u = stops[i];
    const v = stops[i + 1];
    const run: GraphRun = runGraphDijkstra(graph, u, v, mode, profile, 'none');
    if (!run.found) {
      return {
        found: false,
        stops: [...stops],
        legs: [],
        pathNodes: new Int32Array(0),
        pathEdges: new Int32Array(0),
        totalDistanceMeters: 0,
        totalTravelTimeSeconds: 0,
        runtimeMs: nowMs() - t0,
      };
    }

    legs.push({
      fromNode: u,
      toNode: v,
      distanceMeters: run.distanceMeters,
      travelTimeSeconds: run.travelTimeSeconds,
      pathNodes: run.pathNodes,
      pathEdges: run.pathEdges,
    });
    totalDistance += run.distanceMeters;
    totalTime += run.travelTimeSeconds;

    for (let k = i === 0 ? 0 : 1; k < run.pathNodes.length; k++) {
      mergedNodes.push(run.pathNodes[k]);
    }
    for (let k = 0; k < run.pathEdges.length; k++) {
      mergedEdges.push(run.pathEdges[k]);
    }
  }

  return {
    found: true,
    stops: [...stops],
    legs,
    pathNodes: new Int32Array(mergedNodes),
    pathEdges: new Int32Array(mergedEdges),
    totalDistanceMeters: totalDistance,
    totalTravelTimeSeconds: totalTime,
    runtimeMs: nowMs() - t0,
  };
}

/**
 * Generates up to K loopless alternative routes via Yen's K-Shortest and reports edge overlap %.
 */
export function computeAlternativeRoutes(
  graph: RoadGraph,
  startNode: number,
  endNode: number,
  k: number = 3,
  mode: GraphCostMode = 'fastest',
  profile: TravelProfile = 'driving'
): AlternativeRoutesResult {
  const t0 = nowMs();
  const cappedK = Math.max(1, Math.min(5, Math.floor(k)));
  const yens = runGraphYensKShortest(
    graph,
    startNode,
    endNode,
    mode,
    profile,
    'none',
    cappedK
  );

  if (!yens.found || !yens.alternativePaths || yens.alternativePaths.length === 0) {
    return { found: false, routes: [], runtimeMs: nowMs() - t0 };
  }

  const primaryEdges = new Set(Array.from(yens.alternativePaths[0].pathEdges));
  const summaries: AlternativeRouteSummary[] = yens.alternativePaths.map((alt, idx) => {
    let shared = 0;
    for (let i = 0; i < alt.pathEdges.length; i++) {
      if (primaryEdges.has(alt.pathEdges[i])) shared++;
    }
    const denom = Math.max(1, alt.pathEdges.length);
    return {
      ...alt,
      index: idx,
      overlapPercentWithPrimary: Number(((shared / denom) * 100).toFixed(1)),
    };
  });

  return {
    found: true,
    routes: summaries,
    runtimeMs: nowMs() - t0,
  };
}

/**
 * Runs single-source Dijkstra with full parent tracking to extract distances & times to all targets.
 */
function runSingleSourceAllTargets(
  graph: RoadGraph,
  origin: number,
  profile: TravelProfile,
  mode: GraphCostMode
): {
  dist: Float64Array;
  parentNode: Int32Array;
  parentEdge: Int32Array;
} {
  const n = graph.nodeCount;
  const dist = new Float64Array(n).fill(Infinity);
  const visited = new Uint8Array(n);
  const parentNode = new Int32Array(n).fill(-1);
  const parentEdge = new Int32Array(n).fill(-1);

  if (origin < 0 || origin >= n) {
    return { dist, parentNode, parentEdge };
  }

  const pq = new PriorityQueue<number>(
    (a, b) => a.priority - b.priority || a.tieBreak - b.tieBreak
  );
  dist[origin] = 0;
  pq.push(origin, 0, origin);

  while (!pq.isEmpty()) {
    const u = pq.pop();
    if (u === undefined || visited[u]) continue;
    visited[u] = 1;

    getNeighborEdgesForProfile(graph, u, profile, (v, eid, len, spd) => {
      if (visited[v]) return;
      const w = resolveEdgeCost(len, spd, mode);
      const next = dist[u] + w;
      if (next < dist[v]) {
        dist[v] = next;
        parentNode[v] = u;
        parentEdge[v] = eid;
        pq.push(v, next, v);
      }
    });
  }

  return { dist, parentNode, parentEdge };
}

/**
 * Computes an N x N distance & travel-time matrix over bounded node selections (<= MAX_MATRIX_NODES).
 */
export function computeDistanceTimeMatrix(
  graph: RoadGraph,
  nodes: number[],
  profile: TravelProfile = 'driving',
  mode: GraphCostMode = 'fastest'
): DistanceTimeMatrixResult {
  const t0 = nowMs();
  if (nodes.length === 0 || nodes.length > MAX_MATRIX_NODES) {
    throw new Error(
      `OD Matrix supports 1 to ${MAX_MATRIX_NODES} nodes (received ${nodes.length}).`
    );
  }

  const n = nodes.length;
  const distanceMeters: number[][] = Array.from({ length: n }, () => new Array(n).fill(Infinity));
  const travelTimeSeconds: number[][] = Array.from({ length: n }, () =>
    new Array(n).fill(Infinity)
  );
  const costMatrix: number[][] = Array.from({ length: n }, () => new Array(n).fill(Infinity));
  const reachable: boolean[][] = Array.from({ length: n }, () => new Array(n).fill(false));

  for (let i = 0; i < n; i++) {
    const src = nodes[i];
    const { dist, parentNode, parentEdge } = runSingleSourceAllTargets(
      graph,
      src,
      profile,
      mode
    );

    for (let j = 0; j < n; j++) {
      if (i === j) {
        distanceMeters[i][j] = 0;
        travelTimeSeconds[i][j] = 0;
        costMatrix[i][j] = 0;
        reachable[i][j] = true;
        continue;
      }
      const dst = nodes[j];
      if (!Number.isFinite(dist[dst])) continue;
      const recon = reconstructGraphPath(graph, src, dst, parentNode, parentEdge, profile);
      distanceMeters[i][j] = recon.distanceMeters;
      travelTimeSeconds[i][j] = recon.travelTimeSeconds;
      costMatrix[i][j] = dist[dst];
      reachable[i][j] = true;
    }
  }

  return {
    nodes: [...nodes],
    mode,
    profile,
    distanceMeters,
    travelTimeSeconds,
    costMatrix,
    reachable,
    runtimeMs: nowMs() - t0,
  };
}

/**
 * Computes multi-tier reachability / isochrone bands from an origin node.
 */
export function computeReachabilityIsochrones(
  graph: RoadGraph,
  originNode: number,
  cutoffsInput: number[],
  metric: 'time' | 'distance' = 'time',
  profile: TravelProfile = 'driving'
): IsochroneResult {
  const t0 = nowMs();
  const cutoffs = Array.from(
    new Set(cutoffsInput.filter((c) => Number.isFinite(c) && c > 0))
  ).sort((a, b) => a - b);

  if (cutoffs.length === 0) {
    throw new Error('At least one positive isochrone cutoff is required.');
  }
  const maxCutoff = cutoffs[cutoffs.length - 1];
  const mode: GraphCostMode = metric === 'time' ? 'fastest' : 'shortest';

  const n = graph.nodeCount;
  const nodeCosts = new Float64Array(n).fill(Infinity);
  const visited = new Uint8Array(n);
  const nodeBuckets = new Int32Array(n).fill(-1);
  const edgeBuckets = new Int32Array(graph.edgeCount).fill(-1);

  if (originNode >= 0 && originNode < n) {
    const pq = new PriorityQueue<number>(
      (a, b) => a.priority - b.priority || a.tieBreak - b.tieBreak
    );
    nodeCosts[originNode] = 0;
    pq.push(originNode, 0, originNode);

    while (!pq.isEmpty()) {
      const u = pq.pop();
      if (u === undefined || visited[u]) continue;
      const costU = nodeCosts[u];
      if (costU > maxCutoff) break;
      visited[u] = 1;

      getNeighborEdgesForProfile(graph, u, profile, (v, _eid, len, spd) => {
        if (visited[v]) return;
        const w = resolveEdgeCost(len, spd, mode);
        const next = costU + w;
        if (next <= maxCutoff && next < nodeCosts[v]) {
          nodeCosts[v] = next;
          pq.push(v, next, v);
        }
      });
    }
  }

  const reachableCountsByBucket = new Array(cutoffs.length).fill(0);
  for (let u = 0; u < n; u++) {
    const c = nodeCosts[u];
    if (!Number.isFinite(c) || c > maxCutoff) continue;
    for (let b = 0; b < cutoffs.length; b++) {
      if (c <= cutoffs[b]) {
        nodeBuckets[u] = b;
        // Cumulative reachability count inside bucket b
        for (let k = b; k < cutoffs.length; k++) {
          reachableCountsByBucket[k]++;
        }
        break;
      }
    }
  }

  const hasFlags = graph.edgeFlags && graph.edgeFlags.length === graph.edgeCount;
  for (let eid = 0; eid < graph.edgeCount; eid++) {
    if (hasFlags && !isEdgeAllowedForProfile(graph.edgeFlags[eid], profile)) continue;
    const u = graph.edgeFrom[eid];
    const v = graph.edgeTo[eid];
    const bu = nodeBuckets[u];
    const bv = nodeBuckets[v];
    if (bu !== -1 && bv !== -1) {
      edgeBuckets[eid] = Math.max(bu, bv);
    } else if (bu !== -1 && profile === 'walking') {
      const len = graph.edgeLengths[eid];
      const spd = getEdgeSpeedForProfile(graph, eid, profile);
      const stepCost = resolveEdgeCost(len, spd, mode);
      const est = nodeCosts[u] + stepCost;
      if (est <= maxCutoff) {
        for (let b = 0; b < cutoffs.length; b++) {
          if (est <= cutoffs[b]) {
            edgeBuckets[eid] = b;
            break;
          }
        }
      }
    }
  }

  const coveragePercentByBucket = reachableCountsByBucket.map((cnt) =>
    n > 0 ? Number(((cnt / n) * 100).toFixed(1)) : 0
  );

  return {
    originNode,
    metric,
    profile,
    cutoffs,
    nodeBuckets,
    edgeBuckets,
    nodeCosts,
    reachableCountsByBucket,
    coveragePercentByBucket,
    runtimeMs: nowMs() - t0,
  };
}

/**
 * Exact Held-Karp bitmask DP solver over small stop matrices (n <= MAX_EXACT_TSP_STOPS).
 * Always starts at stop 0 (depot). Returns index order of stops.
 */
function solveHeldKarp(
  costMatrix: number[][],
  roundTrip: boolean
): number[] | null {
  const n = costMatrix.length;
  if (n === 1) return roundTrip ? [0, 0] : [0];
  if (n > MAX_EXACT_TSP_STOPS) {
    throw new Error(
      `Exact Held-Karp TSP is capped at ${MAX_EXACT_TSP_STOPS} stops to guarantee bounded runtime.`
    );
  }

  const fullMask = (1 << n) - 1;
  // dp[mask * n + last] = min cost to visit `mask` ending at `last` (starting at 0)
  const dp = new Float64Array((1 << n) * n).fill(Infinity);
  const parent = new Int32Array((1 << n) * n).fill(-1);

  dp[1 * n + 0] = 0;

  for (let mask = 1; mask <= fullMask; mask += 2) {
    // Only consider masks containing depot (bit 0)
    for (let u = 0; u < n; u++) {
      if ((mask & (1 << u)) === 0) continue;
      const curCost = dp[mask * n + u];
      if (!Number.isFinite(curCost)) continue;

      for (let v = 1; v < n; v++) {
        if ((mask & (1 << v)) !== 0) continue;
        const w = costMatrix[u][v];
        if (!Number.isFinite(w)) continue;
        const nextMask = mask | (1 << v);
        const idx = nextMask * n + v;
        const cand = curCost + w;
        if (cand < dp[idx]) {
          dp[idx] = cand;
          parent[idx] = u;
        }
      }
    }
  }

  let bestCost = Infinity;
  let bestLast = -1;
  for (let last = 1; last < n; last++) {
    const base = dp[fullMask * n + last];
    if (!Number.isFinite(base)) continue;
    const ret = roundTrip ? costMatrix[last][0] : 0;
    if (!Number.isFinite(ret)) continue;
    if (base + ret < bestCost) {
      bestCost = base + ret;
      bestLast = last;
    }
  }

  if (bestLast === -1) return null;

  const order: number[] = [];
  let mask = fullMask;
  let cur = bestLast;
  while (cur !== -1) {
    order.push(cur);
    const prev = parent[mask * n + cur];
    mask &= ~(1 << cur);
    cur = prev;
  }
  order.reverse();
  if (roundTrip) order.push(0);
  return order;
}

/**
 * Nearest-Neighbor constructive heuristic followed by deterministic 2-opt local refinement.
 */
function solveNearestNeighbor2Opt(
  costMatrix: number[][],
  roundTrip: boolean
): number[] | null {
  const n = costMatrix.length;
  if (n === 1) return roundTrip ? [0, 0] : [0];

  const visited = new Uint8Array(n);
  const route: number[] = [0];
  visited[0] = 1;

  for (let step = 1; step < n; step++) {
    const cur = route[route.length - 1];
    let bestNext = -1;
    let bestCost = Infinity;
    for (let cand = 1; cand < n; cand++) {
      if (!visited[cand] && costMatrix[cur][cand] < bestCost) {
        bestCost = costMatrix[cur][cand];
        bestNext = cand;
      }
    }
    if (bestNext === -1 || !Number.isFinite(bestCost)) return null;
    visited[bestNext] = 1;
    route.push(bestNext);
  }

  if (roundTrip) {
    if (!Number.isFinite(costMatrix[route[route.length - 1]][0])) return null;
    route.push(0);
  }

  // Deterministic 2-opt improvement (keep depot fixed at route[0] and route[end] when roundTrip)
  const lastEdgeStop = roundTrip ? route.length - 1 : route.length;
  let improved = true;
  let iter = 0;
  const maxIter = 500;

  while (improved && iter < maxIter) {
    improved = false;
    iter++;
    for (let i = 1; i < lastEdgeStop - 2; i++) {
      for (let j = i + 1; j < lastEdgeStop - (roundTrip ? 0 : 1); j++) {
        const a = route[i - 1];
        const b = route[i];
        const c = route[j];
        const d = j + 1 < route.length ? route[j + 1] : -1;

        const curCost =
          costMatrix[a][b] + (d !== -1 ? costMatrix[c][d] : 0);
        const newCost =
          costMatrix[a][c] + (d !== -1 ? costMatrix[b][d] : 0);

        // Reverse segment [i..j] if symmetric / directed check passes cleanly
        if (Number.isFinite(newCost) && newCost + 1e-9 < curCost) {
          // Verify all reversed edges inside [i..j] remain traversable on directed graphs
          let validReverse = true;
          let revSegCost = 0;
          let oldSegCost = 0;
          for (let k = i; k < j; k++) {
            const forwardCost = costMatrix[route[k]][route[k + 1]];
            const backwardCost = costMatrix[route[k + 1]][route[k]];
            if (!Number.isFinite(backwardCost)) {
              validReverse = false;
              break;
            }
            oldSegCost += forwardCost;
            revSegCost += backwardCost;
          }
          if (!validReverse) continue;

          if (newCost + revSegCost + 1e-9 < curCost + oldSegCost) {
            let l = i;
            let r = j;
            while (l < r) {
              const tmp = route[l];
              route[l] = route[r];
              route[r] = tmp;
              l++;
              r--;
            }
            improved = true;
          }
        }
      }
    }
  }

  return route;
}

/**
 * Runs a bounded TSP / delivery route optimization experiment over graph stops.
 * Explicitly distinguishes Exact Held-Karp DP from Heuristic Nearest-Neighbor + 2-Opt.
 */
export function solveTSPExperiment(
  graph: RoadGraph,
  stops: number[],
  method: TspMethod = 'held_karp',
  roundTrip: boolean = true,
  mode: GraphCostMode = 'fastest',
  profile: TravelProfile = 'driving'
): TspExperimentResult {
  const t0 = nowMs();
  const maxStops =
    method === 'held_karp' ? MAX_EXACT_TSP_STOPS : MAX_HEURISTIC_TSP_STOPS;

  if (stops.length < 2 || stops.length > maxStops) {
    throw new Error(
      `${method === 'held_karp' ? 'Exact Held-Karp' : 'Heuristic 2-Opt'} TSP supports 2 to ${maxStops} stops (received ${stops.length}).`
    );
  }

  const matrix = computeDistanceTimeMatrix(graph, stops, profile, mode);
  const order =
    method === 'held_karp'
      ? solveHeldKarp(matrix.costMatrix, roundTrip)
      : solveNearestNeighbor2Opt(matrix.costMatrix, roundTrip);

  const isExact = method === 'held_karp';
  const guaranteeLabel = isExact
    ? `Exact Global Optimum (Held-Karp Bitmask DP, N <= ${MAX_EXACT_TSP_STOPS})`
    : `Heuristic Approximation (Nearest-Neighbor + 2-Opt Local Search, N <= ${MAX_HEURISTIC_TSP_STOPS})`;

  if (!order) {
    return {
      method,
      isExact,
      guaranteeLabel,
      roundTrip,
      found: false,
      stops: [...stops],
      orderedStopIndices: [],
      orderedStops: [],
      pathNodes: new Int32Array(0),
      pathEdges: new Int32Array(0),
      totalDistanceMeters: 0,
      totalTravelTimeSeconds: 0,
      totalCost: Infinity,
      matrix,
      runtimeMs: nowMs() - t0,
    };
  }

  const orderedStops = order.map((idx) => stops[idx]);
  const stitched = computeMultiWaypointRoute(graph, orderedStops, mode, profile);
  let totalCost = 0;
  for (let i = 0; i < order.length - 1; i++) {
    totalCost += matrix.costMatrix[order[i]][order[i + 1]];
  }

  return {
    method,
    isExact,
    guaranteeLabel,
    roundTrip,
    found: stitched.found,
    stops: [...stops],
    orderedStopIndices: order,
    orderedStops,
    pathNodes: stitched.pathNodes,
    pathEdges: stitched.pathEdges,
    totalDistanceMeters: stitched.totalDistanceMeters,
    totalTravelTimeSeconds: stitched.totalTravelTimeSeconds,
    totalCost,
    matrix,
    runtimeMs: nowMs() - t0,
  };
}
