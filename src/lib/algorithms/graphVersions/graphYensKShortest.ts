import { RecordingLevel, TravelProfile } from '@/domain/types';
import {
  RoadGraph,
  areNodesReachableUndirected,
  getEdgeSpeedForProfile,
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
  k: number = 3
): GraphRun {
  const startTime = nowMs();
  const maxK = Math.max(1, Math.min(10, Math.floor(k)));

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

  for (let kth = 1; kth < maxK; kth++) {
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
  const finished = collector.finish();
  return {
    ...finished,
    pathNodes: best.pathNodes,
    pathEdges: best.pathEdges,
    alternativePaths: confirmed.map((p) => ({
      pathNodes: p.pathNodes,
      pathEdges: p.pathEdges,
      distanceMeters: p.distanceMeters,
      travelTimeSeconds: p.travelTimeSeconds,
    })),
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
