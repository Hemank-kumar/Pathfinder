import { RecordingLevel, TravelProfile } from '@/domain/types';
import {
  RoadGraph,
  areNodesReachableUndirected,
  getEdgeSpeedForProfile,
  isEdgeAllowedForProfile,
} from '@/lib/data/buildGraph';
import { PriorityQueue } from '@/lib/utils/priorityQueue';
import { AlternativeRoute, EventCollector, GraphCostMode, GraphRun } from './types';
import {
  createEmptyGraphRun,
  createTrivialGraphRun,
  getNeighborEdgesForProfile,
  isValidGraphQuery,
  nowMs,
  resolveEdgeCost,
} from './graphShared';

export interface YenPathResult extends AlternativeRoute {
  cost: number;
}

function runMaskedDijkstra(
  graph: RoadGraph,
  startNode: number,
  endNode: number,
  mode: GraphCostMode,
  profile: TravelProfile,
  blockedNodes: Uint8Array,
  blockedEdges: Uint8Array,
  collector?: EventCollector,
  exploredEdgesMask?: Uint8Array
): {
  path: YenPathResult | null;
  visitedCount: number;
  exploredEdgeDelta: number;
} {
  if (blockedNodes[startNode] || blockedNodes[endNode]) {
    return { path: null, visitedCount: 0, exploredEdgeDelta: 0 };
  }

  // Honor turn restrictions in Yen's spurs via edge-state Dijkstra when present
  if (profile !== 'walking' && graph.prohibitedTurns && graph.prohibitedTurns.size > 0) {
    const gEdge = new Float64Array(graph.edgeCount).fill(Infinity);
    const parentEdgeState = new Int32Array(graph.edgeCount).fill(-1);
    const closedEdge = new Uint8Array(graph.edgeCount);
    const visitedNodesMask = new Uint8Array(graph.nodeCount);
    const pqEdge = new PriorityQueue<number>((a, b) =>
      a.priority !== b.priority ? a.priority - b.priority : a.item - b.item
    );

    const hasFlags = graph.edgeFlags && graph.edgeFlags.length === graph.edgeCount;
    let visitedCount = 1;
    visitedNodesMask[startNode] = 1;
    let exploredEdgeDelta = 0;

    for (let i = graph.offsets[startNode]; i < graph.offsets[startNode + 1]; i++) {
      const e = graph.edgeIds[i];
      if (blockedEdges[e]) continue;
      if (hasFlags && !isEdgeAllowedForProfile(graph.edgeFlags[e], profile)) continue;
      const v = graph.targets[i];
      if (blockedNodes[v]) continue;
      const spd =
        graph.edgeHighwayCodes && graph.edgeHighwayCodes.length === graph.edgeCount
          ? getEdgeSpeedForProfile(graph, e, profile)
          : graph.speeds[i];
      const cost = resolveEdgeCost(graph.lengths[i], spd, mode);
      if (cost < gEdge[e]) {
        gEdge[e] = cost;
        pqEdge.push(e, cost);
        if (collector) collector.record(e, startNode, v, 1);
        if (exploredEdgesMask && exploredEdgesMask[e] === 0) {
          exploredEdgesMask[e] = 1;
          exploredEdgeDelta++;
        }
      }
    }

    let goalEdge = -1;
    while (!pqEdge.isEmpty()) {
      const e = pqEdge.pop()!;
      if (closedEdge[e]) continue;
      closedEdge[e] = 1;
      const u = graph.edgeTo[e];
      if (visitedNodesMask[u] === 0) {
        visitedNodesMask[u] = 1;
        visitedCount++;
      }
      if (collector) collector.record(e, graph.edgeFrom[e], u, 0);
      if (u === endNode) {
        goalEdge = e;
        break;
      }

      const prohibitedFromE = graph.prohibitedTurns.get(e);
      for (let i = graph.offsets[u]; i < graph.offsets[u + 1]; i++) {
        const nextEdge = graph.edgeIds[i];
        if (closedEdge[nextEdge] || blockedEdges[nextEdge]) continue;
        if (hasFlags && !isEdgeAllowedForProfile(graph.edgeFlags[nextEdge], profile)) continue;
        if (prohibitedFromE && prohibitedFromE.has(nextEdge)) continue;
        const v = graph.targets[i];
        if (blockedNodes[v]) continue;
        const spd =
          graph.edgeHighwayCodes && graph.edgeHighwayCodes.length === graph.edgeCount
            ? getEdgeSpeedForProfile(graph, nextEdge, profile)
            : graph.speeds[i];
        const cand = gEdge[e] + resolveEdgeCost(graph.lengths[i], spd, mode);
        if (cand < gEdge[nextEdge]) {
          gEdge[nextEdge] = cand;
          parentEdgeState[nextEdge] = e;
          pqEdge.push(nextEdge, cand);
          if (collector) collector.record(nextEdge, u, v, 1);
          if (exploredEdgesMask && exploredEdgesMask[nextEdge] === 0) {
            exploredEdgesMask[nextEdge] = 1;
            exploredEdgeDelta++;
          }
        }
      }
    }

    if (goalEdge === -1) {
      return { path: null, visitedCount, exploredEdgeDelta };
    }
    const edges: number[] = [];
    const nodes: number[] = [endNode];
    let distanceMeters = 0;
    let travelTimeSeconds = 0;
    let currE = goalEdge;
    while (currE !== -1) {
      edges.push(currE);
      nodes.push(graph.edgeFrom[currE]);
      const len = graph.edgeLengths[currE];
      const spd =
        graph.edgeHighwayCodes && graph.edgeHighwayCodes.length === graph.edgeCount
          ? getEdgeSpeedForProfile(graph, currE, profile)
          : graph.edgeSpeeds[currE];
      distanceMeters += len;
      travelTimeSeconds += len / Math.max(0.1, spd);
      currE = parentEdgeState[currE];
    }
    edges.reverse();
    nodes.reverse();
    return {
      path: {
        pathNodes: new Int32Array(nodes),
        pathEdges: new Int32Array(edges),
        distanceMeters,
        travelTimeSeconds,
        cost: gEdge[goalEdge],
      },
      visitedCount,
      exploredEdgeDelta,
    };
  }

  const gScore = new Float64Array(graph.nodeCount).fill(Infinity);
  const parentNode = new Int32Array(graph.nodeCount).fill(-1);
  const parentEdge = new Int32Array(graph.nodeCount).fill(-1);
  const visited = new Uint8Array(graph.nodeCount);

  const pq = new PriorityQueue<number>((a, b) =>
    a.priority !== b.priority ? a.priority - b.priority : a.item - b.item
  );
  gScore[startNode] = 0;
  pq.push(startNode, 0);

  let visitedCount = 0;
  let exploredEdgeDelta = 0;
  let found = false;

  while (!pq.isEmpty()) {
    const u = pq.pop()!;
    if (visited[u]) continue;
    visited[u] = 1;
    visitedCount++;

    if (collector && parentEdge[u] !== -1) {
      collector.record(parentEdge[u], parentNode[u], u, 0);
    }

    if (u === endNode) {
      found = true;
      break;
    }

    getNeighborEdgesForProfile(graph, u, profile, (v, eid, len, spd) => {
      if (visited[v] || blockedNodes[v] || blockedEdges[eid]) return;
      const cost = resolveEdgeCost(len, spd, mode);
      const cand = gScore[u] + cost;
      if (cand < gScore[v]) {
        gScore[v] = cand;
        parentNode[v] = u;
        parentEdge[v] = eid;
        pq.push(v, cand);

        if (collector) {
          collector.record(eid, u, v, 1);
        }
        if (exploredEdgesMask && exploredEdgesMask[eid] === 0) {
          exploredEdgesMask[eid] = 1;
          exploredEdgeDelta++;
        }
      }
    });
  }

  if (!found) {
    return { path: null, visitedCount, exploredEdgeDelta };
  }

  const nodes: number[] = [];
  const edges: number[] = [];
  let distanceMeters = 0;
  let travelTimeSeconds = 0;

  let curr = endNode;
  while (curr !== startNode && curr !== -1) {
    nodes.push(curr);
    const eid = parentEdge[curr];
    if (eid !== -1) {
      edges.push(eid);
      const len = graph.edgeLengths[eid];
      const spd =
        graph.edgeHighwayCodes && graph.edgeHighwayCodes.length === graph.edgeCount
          ? getEdgeSpeedForProfile(graph, eid, profile)
          : graph.edgeSpeeds[eid];
      distanceMeters += len;
      travelTimeSeconds += len / Math.max(0.1, spd);
    }
    curr = parentNode[curr];
  }
  nodes.push(startNode);
  nodes.reverse();
  edges.reverse();

  return {
    path: {
      pathNodes: new Int32Array(nodes),
      pathEdges: new Int32Array(edges),
      distanceMeters,
      travelTimeSeconds,
      cost: gScore[endNode],
    },
    visitedCount,
    exploredEdgeDelta,
  };
}

function pathKey(nodes: Int32Array): string {
  return Array.from(nodes).join(',');
}

export function runGraphYensKShortest(
  graph: RoadGraph,
  startNode: number,
  endNode: number,
  mode: GraphCostMode = 'shortest',
  profile: TravelProfile = 'driving',
  recordingLevel: RecordingLevel = 'full',
  k: number = 3,
  diversityFilter: boolean = false
): GraphRun {
  const startTime = nowMs();
  const maxK = Math.max(1, Math.min(10, Math.floor(k)));
  const poolLimit = diversityFilter ? Math.min(20, maxK * 3) : maxK;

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

  const collector = new EventCollector(
    Math.min(100000, Math.max(1024, graph.edgeCount * 2)),
    recordingLevel
  );
  const exploredEdgesMask = new Uint8Array(graph.edgeCount);
  const blockedNodes = new Uint8Array(graph.nodeCount);
  const blockedEdges = new Uint8Array(graph.edgeCount);

  let totalVisited = 0;
  let totalExploredEdges = 0;

  const first = runMaskedDijkstra(
    graph,
    startNode,
    endNode,
    mode,
    profile,
    blockedNodes,
    blockedEdges,
    collector,
    exploredEdgesMask
  );
  totalVisited += first.visitedCount;
  totalExploredEdges += first.exploredEdgeDelta;

  if (!first.path) {
    const finished = collector.finish();
    return {
      ...finished,
      pathNodes: new Int32Array(0),
      pathEdges: new Int32Array(0),
      alternativePaths: [],
      found: false,
      visitedNodeCount: totalVisited,
      exploredEdgeCount: totalExploredEdges,
      distanceMeters: 0,
      travelTimeSeconds: 0,
      runtimeMs: nowMs() - startTime,
      mode,
      profile,
    };
  }

  const confirmed: YenPathResult[] = [first.path];
  const candidates: YenPathResult[] = [];
  const seenCandidateKeys = new Set<string>([pathKey(first.path.pathNodes)]);

  for (let kth = 1; kth < poolLimit; kth++) {
    const prevPath = confirmed[kth - 1];
    const prevNodes = prevPath.pathNodes;
    const prevEdges = prevPath.pathEdges;

    for (let i = 0; i < prevNodes.length - 1; i++) {
      const spurNode = prevNodes[i];
      const rootNodes = prevNodes.slice(0, i + 1);
      const rootEdges = prevEdges.slice(0, i);

      blockedNodes.fill(0);
      blockedEdges.fill(0);

      // Block edges shared with previously confirmed paths that share the same root prefix
      for (const p of confirmed) {
        if (p.pathNodes.length > i && p.pathEdges.length > i) {
          let sameRoot = true;
          for (let r = 0; r <= i; r++) {
            if (p.pathNodes[r] !== rootNodes[r]) {
              sameRoot = false;
              break;
            }
          }
          if (sameRoot) {
            blockedEdges[p.pathEdges[i]] = 1;
          }
        }
      }

      // Enforce loopless path by blocking rootNodes[0..i-1]
      for (let r = 0; r < i; r++) {
        blockedNodes[rootNodes[r]] = 1;
      }

      const spurRes = runMaskedDijkstra(
        graph,
        spurNode,
        endNode,
        mode,
        profile,
        blockedNodes,
        blockedEdges
      );
      totalVisited += spurRes.visitedCount;

      if (spurRes.path) {
        const totalNodes = new Int32Array(rootNodes.length - 1 + spurRes.path.pathNodes.length);
        totalNodes.set(rootNodes.slice(0, rootNodes.length - 1), 0);
        totalNodes.set(spurRes.path.pathNodes, rootNodes.length - 1);

        const totalEdges = new Int32Array(rootEdges.length + spurRes.path.pathEdges.length);
        totalEdges.set(rootEdges, 0);
        totalEdges.set(spurRes.path.pathEdges, rootEdges.length);

        const key = pathKey(totalNodes);
        if (!seenCandidateKeys.has(key)) {
          seenCandidateKeys.add(key);

          let distMeters = 0;
          let timeSec = 0;
          let totalCost = 0;
          for (let eIdx = 0; eIdx < totalEdges.length; eIdx++) {
            const eid = totalEdges[eIdx];
            const len = graph.edgeLengths[eid];
            const spd =
              graph.edgeHighwayCodes && graph.edgeHighwayCodes.length === graph.edgeCount
                ? getEdgeSpeedForProfile(graph, eid, profile)
                : graph.edgeSpeeds[eid];
            distMeters += len;
            timeSec += len / Math.max(0.1, spd);
            totalCost += resolveEdgeCost(len, spd, mode);
          }

          candidates.push({
            pathNodes: totalNodes,
            pathEdges: totalEdges,
            distanceMeters: distMeters,
            travelTimeSeconds: timeSec,
            cost: totalCost,
          });
        }
      }
    }

    if (candidates.length === 0) break;
    candidates.sort((a, b) => a.cost - b.cost);
    confirmed.push(candidates.shift()!);
  }

  const best = confirmed[0];
  const bestEdgesSet = new Set<number>(best.pathEdges);
  const overlapWith = (a: Int32Array, b: Set<number>): number => {
    if (a.length === 0) return 0;
    let shared = 0;
    for (let i = 0; i < a.length; i++) {
      if (b.has(a[i])) shared++;
    }
    return shared / Math.max(a.length, b.size);
  };

  let selected = confirmed;
  if (diversityFilter && confirmed.length > 1) {
    const diverse: YenPathResult[] = [confirmed[0]];
    for (let i = 1; i < confirmed.length && diverse.length < maxK; i++) {
      const candidate = confirmed[i];
      const tooSimilar = diverse.some((picked) => {
        const set = new Set<number>(picked.pathEdges);
        return overlapWith(candidate.pathEdges, set) > 0.78;
      });
      if (!tooSimilar) {
        diverse.push(candidate);
      }
    }
    selected = diverse;
  } else {
    selected = confirmed.slice(0, maxK);
  }

  const selectionKind: 'exact_k_shortest' | 'diversity_filtered' = diversityFilter
    ? 'diversity_filtered'
    : 'exact_k_shortest';

  const enrichedAlternatives: AlternativeRoute[] = selected.map((p) => {
    const baseCost = Math.max(1e-6, best.cost);
    const pctDiff = ((p.cost - best.cost) / baseCost) * 100;
    let shared = 0;
    for (let i = 0; i < p.pathEdges.length; i++) {
      if (bestEdgesSet.has(p.pathEdges[i])) shared++;
    }
    const overlapPct =
      p.pathEdges.length > 0 ? Math.round((shared / p.pathEdges.length) * 100) : 0;
    return {
      pathNodes: p.pathNodes,
      pathEdges: p.pathEdges,
      distanceMeters: p.distanceMeters,
      travelTimeSeconds: p.travelTimeSeconds,
      totalCost: p.cost,
      percentDiff: Number(pctDiff.toFixed(1)),
      sharedEdgeOverlapPercent: overlapPct,
      selectionKind,
    };
  });

  const finished = collector.finish();
  return {
    ...finished,
    pathNodes: best.pathNodes,
    pathEdges: best.pathEdges,
    alternativePaths: enrichedAlternatives,
    alternativesMode: selectionKind,
    found: true,
    visitedNodeCount: totalVisited,
    exploredEdgeCount: totalExploredEdges,
    distanceMeters: best.distanceMeters,
    travelTimeSeconds: best.travelTimeSeconds,
    runtimeMs: nowMs() - startTime,
    mode,
    profile,
  };
}

/**
 * Computes up to K validated loopless alternative routes for the UI/worker layer
 * with separate timing, overlap %, and optional diversity filtering.
 */
export function computeRoadAlternativeList(
  graph: RoadGraph,
  startNode: number,
  endNode: number,
  mode: GraphCostMode = 'shortest',
  profile: TravelProfile = 'driving',
  k: number = 3,
  diversityFilter: boolean = false
): { alternatives: AlternativeRoute[]; runtimeMs: number; mode: 'exact_k_shortest' | 'diversity_filtered' } {
  const res = runGraphYensKShortest(
    graph,
    startNode,
    endNode,
    mode,
    profile,
    'none',
    k,
    diversityFilter
  );
  return {
    alternatives: res.alternativePaths ?? [],
    runtimeMs: res.runtimeMs,
    mode: res.alternativesMode ?? (diversityFilter ? 'diversity_filtered' : 'exact_k_shortest'),
  };
}
