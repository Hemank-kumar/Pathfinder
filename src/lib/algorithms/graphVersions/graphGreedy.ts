import { RecordingLevel, TravelProfile } from '@/domain/types';
import { RoadGraph, areNodesReachableUndirected } from '@/lib/data/buildGraph';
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
} from './graphShared';

export function runGraphGreedy(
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

  const endLat = graph.nodeLats[endNode];
  const endLng = graph.nodeLngs[endNode];

  const computeHeuristic = (nodeId: number): number => {
    const lat = graph.nodeLats[nodeId];
    const lng = graph.nodeLngs[nodeId];
    return haversineDistanceMeters(lat, lng, endLat, endLng);
  };

  const collector = new EventCollector(
    Math.min(100000, Math.max(1024, graph.edgeCount * 2)),
    recordingLevel
  );
  const parentNode = new Int32Array(graph.nodeCount).fill(-1);
  const parentEdge = new Int32Array(graph.nodeCount).fill(-1);
  const visited = new Uint8Array(graph.nodeCount);
  const inFrontier = new Uint8Array(graph.nodeCount);
  const exploredEdges = new Uint8Array(graph.edgeCount);

  const pq = new PriorityQueue<number>((a, b) =>
    a.priority !== b.priority ? a.priority - b.priority : a.item - b.item
  );
  pq.push(startNode, computeHeuristic(startNode));
  inFrontier[startNode] = 1;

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
      collector.record(parentEdge[u], parentNode[u], u, 0 /* settled */);
    }

    if (u === endNode) {
      found = true;
      break;
    }

    getNeighborEdgesForProfile(graph, u, profile, (v, edgeId) => {
      if (visited[v] || inFrontier[v]) return;

      inFrontier[v] = 1;
      parentNode[v] = u;
      parentEdge[v] = edgeId;

      pq.push(v, computeHeuristic(v));
      collector.record(edgeId, u, v, 1 /* frontier */);
      if (exploredEdges[edgeId] === 0) {
        exploredEdges[edgeId] = 1;
        exploredEdgeCount++;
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
