import { RecordingLevel, TravelProfile } from '@/domain/types';
import {
  RoadGraph,
  areNodesReachableUndirected,
  getProfileMaxSpeedMs,
} from '@/lib/data/buildGraph';
import { haversineDistanceMeters } from '@/lib/data/geo';
import { PriorityQueue } from '@/lib/utils/priorityQueue';
import { EventCollector, GraphCostMode, GraphRun } from './types';
import {
  createEmptyGraphRun,
  createTrivialGraphRun,
  finalizeGraphRun,
  getNeighborEdgesForProfile,
  isValidGraphQuery,
  nowMs,
  resolveEdgeCost,
} from './graphShared';

export function runGraphWeightedAStar(
  graph: RoadGraph,
  startNode: number,
  endNode: number,
  mode: GraphCostMode = 'shortest',
  profile: TravelProfile = 'driving',
  recordingLevel: RecordingLevel = 'full',
  weight: number = 1.5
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

  const w = Math.max(1.0, weight);
  const endLat = graph.nodeLats[endNode];
  const endLng = graph.nodeLngs[endNode];

  let maxSpeed = getProfileMaxSpeedMs(graph, profile);
  if (mode === 'fastest' && profile === 'driving') {
    for (let i = 0; i < graph.speeds.length; i++) {
      const s = graph.speeds[i];
      if (Number.isFinite(s) && s > maxSpeed) maxSpeed = s;
    }
  }

  const computeHeuristic = (nodeId: number): number => {
    const dist = haversineDistanceMeters(
      graph.nodeLats[nodeId],
      graph.nodeLngs[nodeId],
      endLat,
      endLng
    );
    return mode === 'shortest' ? dist : dist / maxSpeed;
  };

  const collector = new EventCollector(
    Math.min(100000, Math.max(1024, graph.edgeCount * 2)),
    recordingLevel
  );
  const gScore = new Float64Array(graph.nodeCount).fill(Infinity);
  const parentNode = new Int32Array(graph.nodeCount).fill(-1);
  const parentEdge = new Int32Array(graph.nodeCount).fill(-1);
  const visited = new Uint8Array(graph.nodeCount);
  const exploredEdges = new Uint8Array(graph.edgeCount);

  const pq = new PriorityQueue<number>((a, b) => {
    if (a.priority !== b.priority) return a.priority - b.priority;
    if (a.tieBreak !== b.tieBreak) return a.tieBreak - b.tieBreak;
    return a.item - b.item;
  });

  const startH = computeHeuristic(startNode);
  gScore[startNode] = 0;
  pq.push(startNode, w * startH, startH);

  let visitedNodeCount = 0;
  let exploredEdgeCount = 0;
  let found = false;

  while (!pq.isEmpty()) {
    const u = pq.pop();
    if (u === undefined) break;

    if (visited[u]) continue;
    visited[u] = 1;
    visitedNodeCount++;

    if (parentEdge[u] !== -1) {
      collector.record(parentEdge[u], parentNode[u], u, 0);
    }

    if (u === endNode) {
      found = true;
      break;
    }

    getNeighborEdgesForProfile(graph, u, profile, (v, eid, len, spd) => {
      if (visited[v]) return;
      const cost = resolveEdgeCost(len, spd, mode);
      const tentativeG = gScore[u] + cost;
      if (tentativeG < gScore[v]) {
        gScore[v] = tentativeG;
        parentNode[v] = u;
        parentEdge[v] = eid;
        const h = computeHeuristic(v);
        pq.push(v, tentativeG + w * h, h);

        collector.record(eid, u, v, 1);
        if (exploredEdges[eid] === 0) {
          exploredEdges[eid] = 1;
          exploredEdgeCount++;
        }
      }
    });
  }

  return finalizeGraphRun(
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
}
