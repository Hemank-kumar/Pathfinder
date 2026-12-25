import { RecordingLevel, TravelProfile } from '@/domain/types';
import {
  RoadGraph,
  areNodesReachableUndirected,
  getEdgeSpeedForProfile,
  getProfileMaxSpeedMs,
  isEdgeAllowedForProfile,
} from '@/lib/data/buildGraph';
import { haversineDistanceMeters } from '@/lib/data/geo';
import { PriorityQueue } from '@/lib/utils/priorityQueue';
import { EventCollector, GraphCostMode, GraphRun } from './types';
import {
  createEmptyGraphRun,
  createTrivialGraphRun,
  getReverseEdgesForProfile,
  isValidGraphQuery,
  nowMs,
  reconstructForwardFromNextEdges,
  resolveEdgeCost,
} from './graphShared';

function runTurnAwareReverseWeighted(
  graph: RoadGraph,
  startNode: number,
  endNode: number,
  mode: GraphCostMode,
  profile: TravelProfile,
  computeHeuristic: ((nodeId: number) => number) | null,
  heuristicWeight: number,
  startTime: number,
  recordingLevel: RecordingLevel
): GraphRun {
  const collector = new EventCollector(
    Math.min(100000, Math.max(1024, graph.edgeCount * 2)),
    recordingLevel
  );
  const gEdge = new Float64Array(graph.edgeCount).fill(Infinity);
  const childEdgeState = new Int32Array(graph.edgeCount).fill(-1);
  const closedEdge = new Uint8Array(graph.edgeCount);
  const visitedNodes = new Uint8Array(graph.nodeCount);
  const exploredEdges = new Uint8Array(graph.edgeCount);

  const pq = new PriorityQueue<number>((a, b) => {
    if (a.priority !== b.priority) return a.priority - b.priority;
    if (a.tieBreak !== b.tieBreak) return a.tieBreak - b.tieBreak;
    return a.item - b.item;
  });

  let visitedNodeCount = 1;
  visitedNodes[endNode] = 1;
  let exploredEdgeCount = 0;

  const hasFlags = graph.edgeFlags && graph.edgeFlags.length === graph.edgeCount;
  // Seed incoming directed edges (u -> endNode)
  if (graph.revOffsets && graph.revOffsets.length === graph.nodeCount + 1) {
    for (let i = graph.revOffsets[endNode]; i < graph.revOffsets[endNode + 1]; i++) {
      const e = graph.revEdgeIds[i];
      if (hasFlags && !isEdgeAllowedForProfile(graph.edgeFlags[e], profile)) continue;
      const prev = graph.revSources[i];
      const spd =
        graph.edgeHighwayCodes && graph.edgeHighwayCodes.length === graph.edgeCount
          ? getEdgeSpeedForProfile(graph, e, profile)
          : graph.edgeSpeeds[e];
      const cost = resolveEdgeCost(graph.edgeLengths[e], spd, mode);
      if (cost < gEdge[e]) {
        gEdge[e] = cost;
        const h = computeHeuristic ? computeHeuristic(prev) : 0;
        const f = cost + h * heuristicWeight;
        pq.push(e, f, h);
        collector.record(e, endNode, prev, 1, 1.0, 1, cost, f);
        if (exploredEdges[e] === 0) {
          exploredEdges[e] = 1;
          exploredEdgeCount++;
        }
      }
    }
  }

  let startEdge = -1;

  while (!pq.isEmpty()) {
    const e = pq.pop();
    if (e === undefined) break;
    if (closedEdge[e]) continue;
    closedEdge[e] = 1;

    const u = graph.edgeFrom[e];
    const toNode = graph.edgeTo[e];
    if (visitedNodes[u] === 0) {
      visitedNodes[u] = 1;
      visitedNodeCount++;
    }
    const hSettled = computeHeuristic ? computeHeuristic(u) : 0;
    collector.record(e, toNode, u, 0, 1.0, 1, gEdge[e], gEdge[e] + hSettled * heuristicWeight);

    if (u === startNode) {
      startEdge = e;
      break;
    }

    if (graph.revOffsets && graph.revOffsets.length === graph.nodeCount + 1) {
      for (let i = graph.revOffsets[u]; i < graph.revOffsets[u + 1]; i++) {
        const prevEdge = graph.revEdgeIds[i];
        if (closedEdge[prevEdge]) continue;
        if (hasFlags && !isEdgeAllowedForProfile(graph.edgeFlags[prevEdge], profile)) continue;
        // Reverse turn restriction: walking prevEdge -> e forward means A->B->C prohibition
        const prohibitedFromPrev = graph.prohibitedTurns.get(prevEdge);
        if (prohibitedFromPrev && prohibitedFromPrev.has(e)) continue;

        const prevNode = graph.revSources[i];
        const spd =
          graph.edgeHighwayCodes && graph.edgeHighwayCodes.length === graph.edgeCount
            ? getEdgeSpeedForProfile(graph, prevEdge, profile)
            : graph.edgeSpeeds[prevEdge];
        const cost = resolveEdgeCost(graph.edgeLengths[prevEdge], spd, mode);
        const tentativeG = gEdge[e] + cost;

        if (tentativeG < gEdge[prevEdge]) {
          gEdge[prevEdge] = tentativeG;
          childEdgeState[prevEdge] = e;
          const h = computeHeuristic ? computeHeuristic(prevNode) : 0;
          const f = tentativeG + h * heuristicWeight;
          pq.push(prevEdge, f, h);
          collector.record(prevEdge, u, prevNode, 1, 1.0, 1, tentativeG, f);
          if (exploredEdges[prevEdge] === 0) {
            exploredEdges[prevEdge] = 1;
            exploredEdgeCount++;
          }
        }
      }
    }
  }

  const finishedEvents = collector.finish();
  if (startEdge === -1) {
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
      explorationDirection: 'reverse',
    };
  }

  // Reconstruct strictly Start -> End by walking childEdgeState forward
  const edges: number[] = [];
  const nodes: number[] = [startNode];
  let distanceMeters = 0;
  let travelTimeSeconds = 0;
  let currEdge = startEdge;
  while (currEdge !== -1) {
    edges.push(currEdge);
    nodes.push(graph.edgeTo[currEdge]);
    const len = graph.edgeLengths[currEdge];
    const spd =
      graph.edgeHighwayCodes && graph.edgeHighwayCodes.length === graph.edgeCount
        ? getEdgeSpeedForProfile(graph, currEdge, profile)
        : graph.edgeSpeeds[currEdge];
    distanceMeters += len;
    travelTimeSeconds += len / Math.max(0.1, spd);
    currEdge = childEdgeState[currEdge];
  }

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
    explorationDirection: 'reverse',
  };
}

/**
 * Single-direction reverse search (End -> Start) on directed RoadGraph.
 * Traverses incoming edges (`revOffsets`) and respects turn restrictions (`prohibitedTurns`),
 * returning the final route in exact Start -> End order.
 */
export function runGraphReverseSearch(
  algorithm: 'dijkstra' | 'astar' | 'weighted_astar' | 'bfs' | 'dfs' | 'greedy',
  graph: RoadGraph,
  startNode: number,
  endNode: number,
  mode: GraphCostMode = 'shortest',
  profile: TravelProfile = 'driving',
  recordingLevel: RecordingLevel = 'full'
): GraphRun {
  const startTime = nowMs();

  if (!isValidGraphQuery(graph, startNode, endNode)) {
    return {
      ...createEmptyGraphRun(mode, nowMs() - startTime, profile),
      explorationDirection: 'reverse',
    };
  }
  if (startNode === endNode) {
    return {
      ...createTrivialGraphRun(startNode, mode, startTime, profile),
      explorationDirection: 'reverse',
    };
  }
  if (
    graph.componentIds &&
    graph.componentIds.length === graph.nodeCount &&
    !areNodesReachableUndirected(graph, startNode, endNode)
  ) {
    return {
      ...createEmptyGraphRun(mode, nowMs() - startTime, profile),
      explorationDirection: 'reverse',
    };
  }

  const startLat = graph.nodeLats[startNode];
  const startLng = graph.nodeLngs[startNode];

  let maxSpeed = getProfileMaxSpeedMs(graph, profile);
  if (mode === 'fastest' && profile === 'driving') {
    for (let i = 0; i < graph.speeds.length; i++) {
      const s = graph.speeds[i];
      if (Number.isFinite(s) && s > maxSpeed) maxSpeed = s;
    }
  }

  const heuristicToStart = (nodeId: number): number => {
    const dist = haversineDistanceMeters(
      graph.nodeLats[nodeId],
      graph.nodeLngs[nodeId],
      startLat,
      startLng
    );
    return mode === 'shortest' ? dist : dist / maxSpeed;
  };

  if (
    (algorithm === 'dijkstra' || algorithm === 'astar' || algorithm === 'weighted_astar') &&
    profile !== 'walking' &&
    graph.prohibitedTurns &&
    graph.prohibitedTurns.size > 0
  ) {
    return runTurnAwareReverseWeighted(
      graph,
      startNode,
      endNode,
      mode,
      profile,
      algorithm === 'dijkstra' ? null : heuristicToStart,
      algorithm === 'weighted_astar' ? 1.5 : 1.0,
      startTime,
      recordingLevel
    );
  }

  const collector = new EventCollector(
    Math.min(100000, Math.max(1024, graph.edgeCount * 2)),
    recordingLevel
  );
  const nextNode = new Int32Array(graph.nodeCount).fill(-1);
  const nextEdge = new Int32Array(graph.nodeCount).fill(-1);
  const visited = new Uint8Array(graph.nodeCount);
  const exploredEdges = new Uint8Array(graph.edgeCount);

  let visitedNodeCount = 0;
  let exploredEdgeCount = 0;
  let found = false;

  if (algorithm === 'bfs' || algorithm === 'dfs') {
    const discovered = new Uint8Array(graph.nodeCount);
    const frontier: number[] = [endNode];
    discovered[endNode] = 1;
    let head = 0;

    while (algorithm === 'bfs' ? head < frontier.length : frontier.length > 0) {
      const u = algorithm === 'bfs' ? frontier[head++] : frontier.pop()!;
      if (visited[u]) continue;
      visited[u] = 1;
      visitedNodeCount++;

      if (nextEdge[u] !== -1) {
        collector.record(nextEdge[u], nextNode[u], u, 0, 1.0, 1);
      }

      if (u === startNode) {
        found = true;
        break;
      }

      getReverseEdgesForProfile(graph, u, profile, (prev, eid) => {
        if (visited[prev] || discovered[prev]) return;
        discovered[prev] = 1;
        nextNode[prev] = u;
        nextEdge[prev] = eid;
        frontier.push(prev);
        collector.record(eid, u, prev, 1, 1.0, 1);
        if (exploredEdges[eid] === 0) {
          exploredEdges[eid] = 1;
          exploredEdgeCount++;
        }
      });
    }
  } else {
    const gScore = new Float64Array(graph.nodeCount).fill(Infinity);
    const pq = new PriorityQueue<number>((a, b) => {
      if (a.priority !== b.priority) return a.priority - b.priority;
      if (a.tieBreak !== b.tieBreak) return a.tieBreak - b.tieBreak;
      return a.item - b.item;
    });

    const useHeuristic = algorithm !== 'dijkstra';
    const w = algorithm === 'weighted_astar' ? 1.5 : 1.0;
    const isGreedy = algorithm === 'greedy';
    const h0 = useHeuristic ? heuristicToStart(endNode) : 0;

    gScore[endNode] = 0;
    pq.push(endNode, h0 * w, h0);

    while (!pq.isEmpty()) {
      const u = pq.pop();
      if (u === undefined) break;
      if (visited[u]) continue;
      visited[u] = 1;
      visitedNodeCount++;

      const hSettled = useHeuristic ? heuristicToStart(u) : 0;
      const fSettled = isGreedy ? hSettled : gScore[u] + hSettled * w;
      if (nextEdge[u] !== -1) {
        collector.record(nextEdge[u], nextNode[u], u, 0, 1.0, 1, gScore[u], fSettled);
      }

      if (u === startNode) {
        found = true;
        break;
      }

      getReverseEdgesForProfile(graph, u, profile, (prev, eid, len, spd) => {
        if (visited[prev]) return;
        const cost = resolveEdgeCost(len, spd, mode);
        const candG = gScore[u] + cost;
        if (isGreedy ? gScore[prev] === Infinity : candG < gScore[prev]) {
          gScore[prev] = candG;
          nextNode[prev] = u;
          nextEdge[prev] = eid;
          const h = useHeuristic ? heuristicToStart(prev) : 0;
          const f = isGreedy ? h : candG + h * w;
          pq.push(prev, f, h);
          collector.record(eid, u, prev, 1, 1.0, 1, candG, f);
          if (exploredEdges[eid] === 0) {
            exploredEdges[eid] = 1;
            exploredEdgeCount++;
          }
        }
      });
    }
  }

  const finishedEvents = collector.finish();
  const reconstructed =
    found || startNode === endNode
      ? reconstructForwardFromNextEdges(graph, startNode, endNode, nextNode, nextEdge, profile)
      : {
          pathNodes: new Int32Array(0),
          pathEdges: new Int32Array(0),
          distanceMeters: 0,
          travelTimeSeconds: 0,
        };

  return {
    ...finishedEvents,
    ...reconstructed,
    found,
    visitedNodeCount,
    exploredEdgeCount,
    runtimeMs: nowMs() - startTime,
    mode,
    profile,
    explorationDirection: 'reverse',
  };
}
