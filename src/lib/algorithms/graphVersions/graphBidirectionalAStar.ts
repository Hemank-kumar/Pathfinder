import { RecordingLevel, TravelProfile } from '@/domain/types';
import {
  RoadGraph,
  areNodesReachableUndirected,
  getEdgeSpeedForProfile,
  getProfileMaxSpeedMs,
} from '@/lib/data/buildGraph';
import { haversineDistanceMeters } from '@/lib/data/geo';
import { PriorityQueue } from '@/lib/utils/priorityQueue';
import { compareHeapPriority } from '../gridShared';
import { EventCollector, GraphCostMode, GraphRun } from './types';
import {
  createEmptyGraphRun,
  createTrivialGraphRun,
  getNeighborEdgesForProfile,
  getReverseEdgesForProfile,
  isValidGraphQuery,
  nowMs,
  resolveEdgeCost,
} from './graphShared';
import { runTurnAwareBidirectionalWeighted } from './graphBidirectionalTurnAware';

/**
 * Bidirectional A* Search for RoadGraph.
 * Simultaneously explores streets outward from both Start (forward) and Destination (reverse)
 * using consistent balanced potentials p(v) = (h(v, target) - h(start, v)) / 2:
 * keyF = gF + p(v), keyB = gB - p(v), stopping when minKeyF + minKeyB >= best_path_cost.
 */
export function runGraphBidirectionalAStar(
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
      explorationDirection: 'bidirectional',
      meetingNode: -1,
      meetingEdge: -1,
    };
  }
  if (startNode === endNode) {
    return {
      ...createTrivialGraphRun(startNode, mode, startTime, profile),
      explorationDirection: 'bidirectional',
      meetingNode: startNode,
      meetingEdge: -1,
    };
  }
  if (
    graph.componentIds &&
    graph.componentIds.length === graph.nodeCount &&
    !areNodesReachableUndirected(graph, startNode, endNode)
  ) {
    return {
      ...createEmptyGraphRun(mode, nowMs() - startTime, profile),
      explorationDirection: 'bidirectional',
      meetingNode: -1,
      meetingEdge: -1,
    };
  }

  const startLat = graph.nodeLats[startNode];
  const startLng = graph.nodeLngs[startNode];
  const endLat = graph.nodeLats[endNode];
  const endLng = graph.nodeLngs[endNode];

  let maxSpeed = getProfileMaxSpeedMs(graph, profile);
  if (mode === 'fastest' && profile === 'driving') {
    for (let i = 0; i < graph.speeds.length; i++) {
      if (Number.isFinite(graph.speeds[i]) && graph.speeds[i] > maxSpeed) {
        maxSpeed = graph.speeds[i];
      }
    }
  }

  const hToEnd = (node: number): number => {
    const d = haversineDistanceMeters(graph.nodeLats[node], graph.nodeLngs[node], endLat, endLng);
    return mode === 'shortest' ? d : d / maxSpeed;
  };
  const hToStart = (node: number): number => {
    const d = haversineDistanceMeters(graph.nodeLats[node], graph.nodeLngs[node], startLat, startLng);
    return mode === 'shortest' ? d : d / maxSpeed;
  };

  const potential = (node: number): number => (hToEnd(node) - hToStart(node)) * 0.5;

  if (
    profile !== 'walking' &&
    graph.prohibitedTurns &&
    graph.prohibitedTurns.size > 0
  ) {
    return runTurnAwareBidirectionalWeighted(
      graph,
      startNode,
      endNode,
      mode,
      profile,
      recordingLevel,
      hToEnd,
      hToStart
    );
  }

  const collector = new EventCollector(
    Math.min(100000, Math.max(1024, graph.edgeCount * 2)),
    recordingLevel
  );
  const gF = new Float64Array(graph.nodeCount).fill(Infinity);
  const gB = new Float64Array(graph.nodeCount).fill(Infinity);
  const parentNodeF = new Int32Array(graph.nodeCount).fill(-1);
  const parentEdgeF = new Int32Array(graph.nodeCount).fill(-1);
  const nextNodeB = new Int32Array(graph.nodeCount).fill(-1);
  const nextEdgeB = new Int32Array(graph.nodeCount).fill(-1);
  const settledF = new Uint8Array(graph.nodeCount);
  const settledB = new Uint8Array(graph.nodeCount);
  const exploredEdges = new Uint8Array(graph.edgeCount);

  const pqF = new PriorityQueue<number>(compareHeapPriority);
  const pqB = new PriorityQueue<number>(compareHeapPriority);

  const h0 = hToEnd(startNode);
  const pStart = potential(startNode);
  const pEnd = potential(endNode);
  gF[startNode] = 0;
  gB[endNode] = 0;
  pqF.push(startNode, pStart, h0);
  pqB.push(endNode, -pEnd, h0);

  let bestMu = Infinity;
  let meetNode = -1;
  let meetEdge = -1;
  let visitedNodeCount = 0;
  let exploredEdgeCount = 0;

  while (!pqF.isEmpty() && !pqB.isEmpty()) {
    while (!pqF.isEmpty()) {
      const peek = pqF.peek();
      if (peek !== undefined && settledF[peek]) {
        pqF.pop();
      } else {
        break;
      }
    }
    while (!pqB.isEmpty()) {
      const peek = pqB.peek();
      if (peek !== undefined && settledB[peek]) {
        pqB.pop();
      } else {
        break;
      }
    }
    if (pqF.isEmpty() || pqB.isEmpty()) break;

    const topF = pqF.peekPriority() ?? Infinity;
    const topB = pqB.peekPriority() ?? Infinity;
    if (topF + topB >= bestMu) break;

    const expandForward = topF <= topB;

    if (expandForward) {
      const u = pqF.pop()!;
      if (settledF[u]) continue;
      settledF[u] = 1;
      visitedNodeCount++;

      if (parentEdgeF[u] !== -1) {
        const hs = hToEnd(u);
        collector.record(parentEdgeF[u], parentNodeF[u], u, 0, 1.0, 0, gF[u], gF[u] + hs);
      }
      if (settledB[u] && gF[u] + gB[u] < bestMu) {
        bestMu = gF[u] + gB[u];
        meetNode = u;
        meetEdge = nextEdgeB[u] !== -1 ? nextEdgeB[u] : parentEdgeF[u];
      }

      getNeighborEdgesForProfile(graph, u, profile, (v, eid, len, spd) => {
        if (settledF[v]) return;
        const cost = resolveEdgeCost(len, spd, mode);
        const cand = gF[u] + cost;
        if (cand < gF[v]) {
          gF[v] = cand;
          parentNodeF[v] = u;
          parentEdgeF[v] = eid;
          const h = hToEnd(v);
          const key = cand + potential(v);
          pqF.push(v, key, h);

          collector.record(eid, u, v, 1, 1.0, 0, cand, cand + h);
          if (exploredEdges[eid] === 0) {
            exploredEdges[eid] = 1;
            exploredEdgeCount++;
          }
          if (gB[v] < Infinity && cand + gB[v] < bestMu) {
            bestMu = cand + gB[v];
            meetNode = v;
            meetEdge = eid;
          }
        }
      });
    } else {
      const u = pqB.pop()!;
      if (settledB[u]) continue;
      settledB[u] = 1;
      visitedNodeCount++;

      if (nextEdgeB[u] !== -1) {
        const hs = hToStart(u);
        collector.record(nextEdgeB[u], nextNodeB[u], u, 0, 1.0, 1, gB[u], gB[u] + hs);
      }
      if (settledF[u] && gF[u] + gB[u] < bestMu) {
        bestMu = gF[u] + gB[u];
        meetNode = u;
        meetEdge = parentEdgeF[u] !== -1 ? parentEdgeF[u] : nextEdgeB[u];
      }

      getReverseEdgesForProfile(graph, u, profile, (prev, eid, len, spd) => {
        if (settledB[prev]) return;
        const cost = resolveEdgeCost(len, spd, mode);
        const cand = gB[u] + cost;
        if (cand < gB[prev]) {
          gB[prev] = cand;
          nextNodeB[prev] = u;
          nextEdgeB[prev] = eid;
          const h = hToStart(prev);
          const key = cand - potential(prev);
          pqB.push(prev, key, h);

          collector.record(eid, u, prev, 1, 1.0, 1, cand, cand + h);
          if (exploredEdges[eid] === 0) {
            exploredEdges[eid] = 1;
            exploredEdgeCount++;
          }
          if (gF[prev] < Infinity && gF[prev] + cand < bestMu) {
            bestMu = gF[prev] + cand;
            meetNode = prev;
            meetEdge = eid;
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
      explorationDirection: 'bidirectional',
      meetingNode: -1,
      meetingEdge: -1,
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
    explorationDirection: 'bidirectional',
    meetingNode: meetNode,
    meetingEdge: meetEdge,
  };
}
