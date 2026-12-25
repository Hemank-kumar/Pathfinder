import { RecordingLevel, TravelProfile } from '@/domain/types';
import { RoadGraph, areNodesReachableUndirected } from '@/lib/data/buildGraph';
import { EventCollector, GraphCostMode, GraphRun } from './types';
import {
  createEmptyGraphRun,
  createTrivialGraphRun,
  finalizeGraphRun,
  getNeighborEdgesForProfile,
  isValidGraphQuery,
  nowMs,
} from './graphShared';

/**
 * Unweighted Breadth-First Search (minimizes hop/edge count, NOT distance or travel time).
 */
export function runGraphBFS(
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
  const parentNode = new Int32Array(graph.nodeCount).fill(-1);
  const parentEdge = new Int32Array(graph.nodeCount).fill(-1);
  const visited = new Uint8Array(graph.nodeCount);
  const inQueue = new Uint8Array(graph.nodeCount);
  const exploredEdges = new Uint8Array(graph.edgeCount);

  const queue: number[] = [startNode];
  inQueue[startNode] = 1;

  let head = 0;
  let visitedNodeCount = 0;
  let exploredEdgeCount = 0;
  let found = false;

  while (head < queue.length) {
    const u = queue[head++];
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
      if (visited[v] || inQueue[v]) return;

      inQueue[v] = 1;
      parentNode[v] = u;
      parentEdge[v] = edgeId;
      queue.push(v);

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
