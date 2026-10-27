import { RoadGraph } from '@/lib/data/buildGraph';
import { haversineDistanceMeters } from '@/lib/data/geo';
import { PriorityQueue } from '@/lib/utils/priorityQueue';
import { EventCollector, GraphCostMode, GraphRun } from './types';

export function runGraphAStar(
  graph: RoadGraph,
  startNode: number,
  endNode: number,
  mode: GraphCostMode = 'shortest'
): GraphRun {
  const startTime = performance.now();

  if (
    startNode < 0 ||
    startNode >= graph.nodeCount ||
    endNode < 0 ||
    endNode >= graph.nodeCount
  ) {
    return createEmptyRun(mode, performance.now() - startTime);
  }

  const endLat = graph.nodeLats[endNode];
  const endLng = graph.nodeLngs[endNode];
  const maxSpeed = Math.max(0.1, graph.maxSpeed);

  // Admissible heuristic function
  const computeHeuristic = (nodeId: number): number => {
    const lat = graph.nodeLats[nodeId];
    const lng = graph.nodeLngs[nodeId];
    const dist = haversineDistanceMeters(lat, lng, endLat, endLng);
    return mode === 'shortest' ? dist : dist / maxSpeed;
  };

  const collector = new EventCollector(Math.min(100000, graph.edgeCount * 2));
  const gScore = new Float64Array(graph.nodeCount).fill(Infinity);
  const parentNode = new Int32Array(graph.nodeCount).fill(-1);
  const parentEdge = new Int32Array(graph.nodeCount).fill(-1);
  const visited = new Uint8Array(graph.nodeCount);
  const exploredEdges = new Set<number>();

  const pq = new PriorityQueue<number>();
  gScore[startNode] = 0;
  pq.push(startNode, computeHeuristic(startNode));

  let visitedNodeCount = 0;
  let found = false;

  while (!pq.isEmpty()) {
    const u = pq.pop();
    if (u === undefined) break;

    if (visited[u]) continue;
    visited[u] = 1;
    visitedNodeCount++;

    // Settle edge if arrived via a parent edge
    if (parentEdge[u] !== -1) {
      collector.record(parentEdge[u], parentNode[u], u, 0 /* settled */);
    }

    // Stop immediately once destination is popped
    if (u === endNode) {
      found = true;
      break;
    }

    const startEdgeIdx = graph.offsets[u];
    const endEdgeIdx = graph.offsets[u + 1];

    for (let i = startEdgeIdx; i < endEdgeIdx; i++) {
      const v = graph.targets[i];
      if (visited[v]) continue;

      const edgeId = graph.edgeIds[i];
      const length = graph.lengths[i];
      const speed = graph.speeds[i];

      const cost = mode === 'shortest' ? length : length / Math.max(0.1, speed);
      const tentativeG = gScore[u] + cost;

      if (tentativeG < gScore[v]) {
        gScore[v] = tentativeG;
        parentNode[v] = u;
        parentEdge[v] = edgeId;
        const fScore = tentativeG + computeHeuristic(v);
        pq.push(v, fScore);

        collector.record(edgeId, u, v, 1 /* frontier */);
        exploredEdges.add(edgeId);
      }
    }
  }

  // Path reconstruction
  let pathNodes: Int32Array = new Int32Array(0);
  let pathEdges: Int32Array = new Int32Array(0);
  let distanceMeters = 0;
  let travelTimeSeconds = 0;

  if (found || startNode === endNode) {
    const nodes: number[] = [];
    const edges: number[] = [];

    let curr = endNode;
    while (curr !== startNode && curr !== -1) {
      nodes.push(curr);
      const e = parentEdge[curr];
      if (e !== -1) {
        edges.push(e);
        distanceMeters += graph.edgeLengths[e];
        travelTimeSeconds += graph.edgeLengths[e] / Math.max(0.1, graph.edgeSpeeds[e]);
      }
      curr = parentNode[curr];
    }
    nodes.push(startNode);

    nodes.reverse();
    edges.reverse();

    pathNodes = new Int32Array(nodes);
    pathEdges = new Int32Array(edges);
  }

  const finishedEvents = collector.finish();
  const runtimeMs = performance.now() - startTime;

  return {
    ...finishedEvents,
    pathNodes,
    pathEdges,
    found,
    visitedNodeCount,
    exploredEdgeCount: exploredEdges.size,
    distanceMeters,
    travelTimeSeconds,
    runtimeMs,
    mode,
  };
}

function createEmptyRun(mode: GraphCostMode, runtimeMs: number): GraphRun {
  return {
    edgeIds: new Int32Array(0),
    fromNodes: new Int32Array(0),
    toNodes: new Int32Array(0),
    kinds: new Uint8Array(0),
    pathNodes: new Int32Array(0),
    pathEdges: new Int32Array(0),
    found: false,
    visitedNodeCount: 0,
    exploredEdgeCount: 0,
    distanceMeters: 0,
    travelTimeSeconds: 0,
    runtimeMs,
    mode,
  };
}
