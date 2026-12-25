import { RecordingLevel, TravelProfile } from '@/domain/types';
import {
  RoadGraph,
  areNodesReachableUndirected,
  getEdgeSpeedForProfile,
  isEdgeAllowedForProfile,
} from '@/lib/data/buildGraph';
import { haversineDistanceMeters } from '@/lib/data/geo';
import { PriorityQueue } from '@/lib/utils/priorityQueue';
import {
  CandidateRouteSnapshot,
  EventCollector,
  GraphCostMode,
  GraphRun,
  GraphSearchOptions,
} from './types';
import { compareHeapPriority } from '../gridShared';
import {
  createEmptyGraphRun,
  createTrivialGraphRun,
  finalizeGraphRun,
  getNeighborEdgesForProfile,
  isValidGraphQuery,
  nowMs,
  reconstructGraphPath,
  resolveEdgeCost,
  resolveGraphMaxSpeedMs,
  runExtendedPostOptimalitySweep,
} from './graphShared';

function runTurnAwareAStar(
  graph: RoadGraph,
  startNode: number,
  endNode: number,
  mode: GraphCostMode,
  profile: TravelProfile,
  computeHeuristic: (nodeId: number) => number,
  startTime: number,
  recordingLevel: RecordingLevel
): GraphRun {
  const collector = new EventCollector(
    Math.min(100000, Math.max(1024, graph.edgeCount * 2)),
    recordingLevel
  );
  const gEdge = new Float64Array(graph.edgeCount).fill(Infinity);
  const parentEdgeState = new Int32Array(graph.edgeCount).fill(-1);
  const closedEdge = new Uint8Array(graph.edgeCount);
  const visitedNodes = new Uint8Array(graph.nodeCount);
  const exploredEdges = new Uint8Array(graph.edgeCount);

  const pq = new PriorityQueue<number>(compareHeapPriority);

  let visitedNodeCount = 1;
  visitedNodes[startNode] = 1;
  let exploredEdgeCount = 0;

  // Seed outgoing edges from startNode
  const hasFlags = graph.edgeFlags && graph.edgeFlags.length === graph.edgeCount;
  for (let i = graph.offsets[startNode]; i < graph.offsets[startNode + 1]; i++) {
    const e = graph.edgeIds[i];
    if (hasFlags && !isEdgeAllowedForProfile(graph.edgeFlags[e], profile)) continue;
    const v = graph.targets[i];
    const spd =
      graph.edgeHighwayCodes && graph.edgeHighwayCodes.length === graph.edgeCount
        ? getEdgeSpeedForProfile(graph, e, profile)
        : graph.speeds[i];
    const cost = resolveEdgeCost(graph.lengths[i], spd, mode);
    if (cost < gEdge[e]) {
      gEdge[e] = cost;
      const h = computeHeuristic(v);
      const f = cost + h;
      pq.push(e, f, h);
      collector.record(e, startNode, v, 1, 1.0, 0, cost, f);
      if (exploredEdges[e] === 0) {
        exploredEdges[e] = 1;
        exploredEdgeCount++;
      }
    }
  }

  let goalEdge = -1;

  while (!pq.isEmpty()) {
    const e = pq.pop();
    if (e === undefined) break;
    if (closedEdge[e]) continue;
    closedEdge[e] = 1;

    const u = graph.edgeTo[e];
    const fromU = graph.edgeFrom[e];
    if (visitedNodes[u] === 0) {
      visitedNodes[u] = 1;
      visitedNodeCount++;
    }
    const hSettled = computeHeuristic(u);
    collector.record(e, fromU, u, 0, 1.0, 0, gEdge[e], gEdge[e] + hSettled);

    if (u === endNode) {
      goalEdge = e;
      break;
    }

    const prohibitedFromE = graph.prohibitedTurns.get(e);
    for (let i = graph.offsets[u]; i < graph.offsets[u + 1]; i++) {
      const nextEdge = graph.edgeIds[i];
      if (closedEdge[nextEdge]) continue;
      if (hasFlags && !isEdgeAllowedForProfile(graph.edgeFlags[nextEdge], profile)) continue;
      if (prohibitedFromE && prohibitedFromE.has(nextEdge)) continue;

      const v = graph.targets[i];
      const spd =
        graph.edgeHighwayCodes && graph.edgeHighwayCodes.length === graph.edgeCount
          ? getEdgeSpeedForProfile(graph, nextEdge, profile)
          : graph.speeds[i];
      const cost = resolveEdgeCost(graph.lengths[i], spd, mode);
      const tentativeG = gEdge[e] + cost;

      if (tentativeG < gEdge[nextEdge]) {
        gEdge[nextEdge] = tentativeG;
        parentEdgeState[nextEdge] = e;
        const h = computeHeuristic(v);
        const f = tentativeG + h;
        pq.push(nextEdge, f, h);
        collector.record(nextEdge, u, v, 1, 1.0, 0, tentativeG, f);
        if (exploredEdges[nextEdge] === 0) {
          exploredEdges[nextEdge] = 1;
          exploredEdgeCount++;
        }
      }
    }
  }

  const finishedEvents = collector.finish();
  if (goalEdge === -1) {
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

  const edges: number[] = [];
  const nodes: number[] = [endNode];
  let distanceMeters = 0;
  let travelTimeSeconds = 0;

  let currEdge = goalEdge;
  while (currEdge !== -1) {
    edges.push(currEdge);
    nodes.push(graph.edgeFrom[currEdge]);
    const len = graph.edgeLengths[currEdge];
    const spd =
      graph.edgeHighwayCodes && graph.edgeHighwayCodes.length === graph.edgeCount
        ? getEdgeSpeedForProfile(graph, currEdge, profile)
        : graph.edgeSpeeds[currEdge];
    distanceMeters += len;
    travelTimeSeconds += len / Math.max(0.1, spd);
    currEdge = parentEdgeState[currEdge];
  }

  edges.reverse();
  nodes.reverse();

  return {
    ...finishedEvents,
    pathNodes: new Int32Array(nodes),
    pathEdges: new Int32Array(edges),
    found: true,
    visitedNodeCount,
    exploredEdgeCount,
    distanceMeters,
    travelTimeSeconds,
    runtimeMs: nowMs() - startTime,
    mode,
    profile,
    explorationDirection: 'forward',
  };
}

export function runGraphAStar(
  graph: RoadGraph,
  startNode: number,
  endNode: number,
  mode: GraphCostMode = 'shortest',
  profile: TravelProfile = 'driving',
  recordingLevel: RecordingLevel = 'full',
  options?: GraphSearchOptions
): GraphRun {
  const startTime = nowMs();
  const explorationMode = options?.explorationMode ?? 'efficient';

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

  const endLat = graph.nodeLats[endNode];
  const endLng = graph.nodeLngs[endNode];

  const maxSpeed = resolveGraphMaxSpeedMs(graph, profile);

  const computeHeuristic = (nodeId: number): number => {
    const lat = graph.nodeLats[nodeId];
    const lng = graph.nodeLngs[nodeId];
    const dist = haversineDistanceMeters(lat, lng, endLat, endLng);
    return mode === 'shortest' ? dist : dist / maxSpeed;
  };

  if (
    profile !== 'walking' &&
    graph.prohibitedTurns &&
    graph.prohibitedTurns.size > 0
  ) {
    return {
      ...runTurnAwareAStar(
        graph,
        startNode,
        endNode,
        mode,
        profile,
        computeHeuristic,
        startTime,
        recordingLevel
      ),
      explorationMode,
    };
  }

  const collector = new EventCollector(
    Math.min(100000, Math.max(1024, graph.edgeCount * 2)),
    recordingLevel
  );
  const gScore = new Float64Array(graph.nodeCount).fill(Infinity);
  const parentNode = new Int32Array(graph.nodeCount).fill(-1);
  const parentEdge = new Int32Array(graph.nodeCount).fill(-1);
  const visited = new Uint8Array(graph.nodeCount);
  const exploredEdges = new Uint8Array(graph.edgeCount);

  const pq = new PriorityQueue<number>(compareHeapPriority);

  const startH = computeHeuristic(startNode);
  gScore[startNode] = 0;
  pq.push(startNode, startH, startH);

  let visitedNodeCount = 0;
  let exploredEdgeCount = 0;
  let found = false;
  const candidateRoutes: CandidateRouteSnapshot[] = [];

  while (!pq.isEmpty()) {
    const u = pq.pop();
    if (u === undefined) break;

    if (visited[u]) continue;
    visited[u] = 1;
    visitedNodeCount++;

    if (parentEdge[u] !== -1) {
      const hs = computeHeuristic(u);
      collector.record(parentEdge[u], parentNode[u], u, 0 /* settled */, 1.0, 0, gScore[u], gScore[u] + hs);
    }

    if (u === endNode) {
      found = true;
      break;
    }

    getNeighborEdgesForProfile(graph, u, profile, (v, edgeId, length, speed) => {
      if (visited[v]) return;

      const cost = resolveEdgeCost(length, speed, mode);
      const tentativeG = gScore[u] + cost;

      if (tentativeG < gScore[v]) {
        gScore[v] = tentativeG;
        parentNode[v] = u;
        parentEdge[v] = edgeId;
        const h = computeHeuristic(v);
        const f = tentativeG + h;
        pq.push(v, f, h);

        collector.record(edgeId, u, v, 1 /* frontier */, 1.0, 0, tentativeG, f);
        if (exploredEdges[edgeId] === 0) {
          exploredEdges[edgeId] = 1;
          exploredEdgeCount++;
        }

        if (v === endNode && explorationMode !== 'efficient' && candidateRoutes.length < 24) {
          const candPath = reconstructGraphPath(graph, startNode, endNode, parentNode, parentEdge, profile);
          candidateRoutes.push({
            eventIndex: collector.count,
            cost: tentativeG,
            distanceMeters: candPath.distanceMeters,
            travelTimeSeconds: candPath.travelTimeSeconds,
            pathNodes: Array.from(candPath.pathNodes),
            pathEdges: Array.from(candPath.pathEdges),
            isOptimalProof: false,
          });
        }
      }
    });
  }

  const optimalEstablishedAtEvent = collector.count;
  if (candidateRoutes.length > 0) {
    candidateRoutes[candidateRoutes.length - 1].isOptimalProof = true;
  }

  let extendedExplorationStartEvent: number | undefined;
  if (
    explorationMode === 'deep' &&
    found &&
    (options?.extendedExplorationPercent ?? 0) > 0
  ) {
    extendedExplorationStartEvent = collector.count;
    const seeds: number[] = [endNode];
    while (!pq.isEmpty() && seeds.length < 64) {
      const n = pq.pop()!;
      if (!visited[n]) seeds.push(n);
    }
    const ext = runExtendedPostOptimalitySweep({
      graph,
      profile,
      collector,
      exploredEdges,
      visitedNodes: visited,
      seedFrontier: seeds,
      extendedPercent: options?.extendedExplorationPercent ?? 0,
      direction: 0,
    });
    visitedNodeCount += ext.addedVisitedNodes;
    exploredEdgeCount += ext.addedExploredEdges;
  }

  const result = finalizeGraphRun(
    collector,
    graph,
    startNode,
    endNode,
    found,
    parentNode,
    parentEdge,
    visitedNodeCount,
    exploredEdgeCount,
    mode,
    startTime,
    profile
  );

  return {
    ...result,
    explorationMode,
    forwardExploredCount: exploredEdgeCount,
    reverseExploredCount: 0,
    optimalEstablishedAtEvent,
    extendedExplorationStartEvent,
    candidateRoutes,
  };
}
