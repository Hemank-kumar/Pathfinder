import { RecordingLevel, TravelProfile } from '@/domain/types';
import {
  RoadGraph,
  areNodesReachableUndirected,
  getEdgeSpeedForProfile,
  isEdgeAllowedForProfile,
} from '@/lib/data/buildGraph';
import { PriorityQueue } from '@/lib/utils/priorityQueue';
import { EventCollector, GraphCostMode, GraphRun } from './types';
import {
  createEmptyGraphRun,
  createTrivialGraphRun,
  getNeighborEdgesForProfile,
  isValidGraphQuery,
  nowMs,
  resolveEdgeCost,
} from './graphShared';

function getReverseWeightedNeighbors(
  graph: RoadGraph,
  u: number,
  profile: TravelProfile,
  visit: (prevNode: number, edgeId: number, length: number, speed: number) => void
): void {
  const hasFlags = graph.edgeFlags && graph.edgeFlags.length === graph.edgeCount;

  if (graph.revOffsets && graph.revOffsets.length === graph.nodeCount + 1) {
    for (let i = graph.revOffsets[u]; i < graph.revOffsets[u + 1]; i++) {
      const eid = graph.revEdgeIds[i];
      if (hasFlags && !isEdgeAllowedForProfile(graph.edgeFlags[eid], profile)) continue;
      const spd =
        graph.edgeHighwayCodes && graph.edgeHighwayCodes.length === graph.edgeCount
          ? getEdgeSpeedForProfile(graph, eid, profile)
          : graph.edgeSpeeds[eid];
      visit(graph.revSources[i], eid, graph.edgeLengths[eid], spd);
    }
  }

  if (profile === 'walking') {
    for (let i = graph.offsets[u]; i < graph.offsets[u + 1]; i++) {
      const eid = graph.edgeIds[i];
      if (hasFlags && !isEdgeAllowedForProfile(graph.edgeFlags[eid], 'walking')) continue;
      if (hasFlags && (graph.edgeFlags[eid] & 1) === 0) continue;
      const spd =
        graph.edgeHighwayCodes && graph.edgeHighwayCodes.length === graph.edgeCount
          ? getEdgeSpeedForProfile(graph, eid, 'walking')
          : graph.edgeSpeeds[eid];
      visit(graph.targets[i], eid, graph.lengths[i], spd);
    }
  }
}

export function runGraphBidirectionalDijkstra(
  graph: RoadGraph,
  startNode: number,
  endNode: number,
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

  const collector = new EventCollector(
    Math.min(100000, Math.max(1024, graph.edgeCount * 2)),
    recordingLevel
  );
  const distF = new Float64Array(graph.nodeCount).fill(Infinity);
  const distB = new Float64Array(graph.nodeCount).fill(Infinity);
  const parentNodeF = new Int32Array(graph.nodeCount).fill(-1);
  const parentEdgeF = new Int32Array(graph.nodeCount).fill(-1);
  const nextNodeB = new Int32Array(graph.nodeCount).fill(-1);
  const nextEdgeB = new Int32Array(graph.nodeCount).fill(-1);
  const settledF = new Uint8Array(graph.nodeCount);
  const settledB = new Uint8Array(graph.nodeCount);
  const exploredEdges = new Uint8Array(graph.edgeCount);

  const cmp = (a: { item: number; priority: number }, b: { item: number; priority: number }) =>
    a.priority !== b.priority ? a.priority - b.priority : a.item - b.item;

  const pqF = new PriorityQueue<number>(cmp);
  const pqB = new PriorityQueue<number>(cmp);

  distF[startNode] = 0;
  distB[endNode] = 0;
  pqF.push(startNode, 0);
  pqB.push(endNode, 0);

  let bestMu = Infinity;
  let meetNode = -1;
  let visitedNodeCount = 0;
  let exploredEdgeCount = 0;

  while (!pqF.isEmpty() && !pqB.isEmpty()) {
    const topF = pqF.peekPriority() ?? Infinity;
    const topB = pqB.peekPriority() ?? Infinity;
    if (topF + topB >= bestMu) break;

    if (topF <= topB) {
      const u = pqF.pop()!;
      if (settledF[u]) continue;
      settledF[u] = 1;
      visitedNodeCount++;

      if (parentEdgeF[u] !== -1) {
        collector.record(parentEdgeF[u], parentNodeF[u], u, 0);
      }
      if (settledB[u] && distF[u] + distB[u] < bestMu) {
        bestMu = distF[u] + distB[u];
        meetNode = u;
      }

      getNeighborEdgesForProfile(graph, u, profile, (v, eid, len, spd) => {
        if (settledF[v]) return;
        const cost = resolveEdgeCost(len, spd, mode);
        const cand = distF[u] + cost;
        if (cand < distF[v]) {
          distF[v] = cand;
          parentNodeF[v] = u;
          parentEdgeF[v] = eid;
          pqF.push(v, cand);

          collector.record(eid, u, v, 1);
          if (exploredEdges[eid] === 0) {
            exploredEdges[eid] = 1;
            exploredEdgeCount++;
          }
          if (distB[v] < Infinity && cand + distB[v] < bestMu) {
            bestMu = cand + distB[v];
            meetNode = v;
          }
        }
      });
    } else {
      const u = pqB.pop()!;
      if (settledB[u]) continue;
      settledB[u] = 1;
      visitedNodeCount++;

      if (nextEdgeB[u] !== -1) {
        collector.record(nextEdgeB[u], nextNodeB[u], u, 0);
      }
      if (settledF[u] && distF[u] + distB[u] < bestMu) {
        bestMu = distF[u] + distB[u];
        meetNode = u;
      }

      getReverseWeightedNeighbors(graph, u, profile, (prev, eid, len, spd) => {
        if (settledB[prev]) return;
        const cost = resolveEdgeCost(len, spd, mode);
        const cand = distB[u] + cost;
        if (cand < distB[prev]) {
          distB[prev] = cand;
          nextNodeB[prev] = u;
          nextEdgeB[prev] = eid;
          pqB.push(prev, cand);

          collector.record(eid, u, prev, 1);
          if (exploredEdges[eid] === 0) {
            exploredEdges[eid] = 1;
            exploredEdgeCount++;
          }
          if (distF[prev] < Infinity && distF[prev] + cand < bestMu) {
            bestMu = distF[prev] + cand;
            meetNode = prev;
          }
        }
      });
    }
  }

  const finishedEvents = collector.finish();
  if (meetNode === -1 || !Number.isFinite(bestMu)) {
    return {
      ...finishedEvents,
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

  const fNodes: number[] = [];
  const fEdges: number[] = [];
  let curr = meetNode;
  while (curr !== startNode && curr !== -1) {
    fNodes.push(curr);
    if (parentEdgeF[curr] !== -1) fEdges.push(parentEdgeF[curr]);
    curr = parentNodeF[curr];
  }
  fNodes.push(startNode);
  fNodes.reverse();
  fEdges.reverse();

  curr = meetNode;
  while (curr !== endNode && curr !== -1) {
    const eid = nextEdgeB[curr];
    const nxt = nextNodeB[curr];
    if (eid === -1 || nxt === -1) break;
    fEdges.push(eid);
    fNodes.push(nxt);
    curr = nxt;
  }

  let distanceMeters = 0;
  let travelTimeSeconds = 0;
  for (const eid of fEdges) {
    const len = graph.edgeLengths[eid];
    const spd =
      graph.edgeHighwayCodes && graph.edgeHighwayCodes.length === graph.edgeCount
        ? getEdgeSpeedForProfile(graph, eid, profile)
        : graph.edgeSpeeds[eid];
    distanceMeters += len;
    travelTimeSeconds += len / Math.max(0.1, spd);
  }

  return {
    ...finishedEvents,
    pathNodes: new Int32Array(fNodes),
    pathEdges: new Int32Array(fEdges),
    found: true,
    visitedNodeCount,
    exploredEdgeCount,
    distanceMeters,
    travelTimeSeconds,
    runtimeMs: nowMs() - startTime,
    mode,
    profile,
  };
}
