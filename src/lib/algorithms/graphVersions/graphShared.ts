import { TravelProfile } from '@/domain/types';
import {
  RoadGraph,
  getEdgeSpeedForProfile,
  isEdgeAllowedForProfile,
} from '@/lib/data/buildGraph';
import { EventCollector, GraphCostMode, GraphRun } from './types';

export function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

export function createEmptyGraphRun(
  mode: GraphCostMode,
  runtimeMs: number,
  profile: TravelProfile = 'driving'
): GraphRun {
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
    profile,
    explorationDirection: 'forward',
  };
}

export function createTrivialGraphRun(
  nodeId: number,
  mode: GraphCostMode,
  startTime: number,
  profile: TravelProfile = 'driving'
): GraphRun {
  return {
    edgeIds: new Int32Array(0),
    fromNodes: new Int32Array(0),
    toNodes: new Int32Array(0),
    kinds: new Uint8Array(0),
    pathNodes: new Int32Array([nodeId]),
    pathEdges: new Int32Array(0),
    found: true,
    visitedNodeCount: 1,
    exploredEdgeCount: 0,
    distanceMeters: 0,
    travelTimeSeconds: 0,
    runtimeMs: nowMs() - startTime,
    mode,
    profile,
    explorationDirection: 'forward',
  };
}

export function isValidGraphQuery(
  graph: RoadGraph,
  startNode: number,
  endNode: number
): boolean {
  if (!graph || graph.nodeCount <= 0) return false;
  if (graph.offsets.length < graph.nodeCount + 1) return false;
  if (
    !Number.isInteger(startNode) ||
    !Number.isInteger(endNode) ||
    startNode < 0 ||
    startNode >= graph.nodeCount ||
    endNode < 0 ||
    endNode >= graph.nodeCount
  ) {
    return false;
  }
  return true;
}

export function resolveEdgeCost(
  length: number,
  speed: number,
  mode: GraphCostMode
): number {
  if (!Number.isFinite(length) || length < 0) {
    throw new Error(`Invalid edge length: ${length}. Edge lengths must be finite and non-negative.`);
  }
  if (!Number.isFinite(speed) || speed <= 0) {
    if (mode === 'fastest') {
      throw new Error(`Invalid edge speed: ${speed}. Edge speeds must be finite and positive.`);
    }
    return length;
  }
  return mode === 'shortest' ? length : length / speed;
}

export function getNeighborEdgesForProfile(
  graph: RoadGraph,
  u: number,
  profile: TravelProfile,
  visitNeighbor: (v: number, edgeId: number, length: number, speed: number) => void
): void {
  const hasFlags = graph.edgeFlags && graph.edgeFlags.length === graph.edgeCount;

  // Forward edges
  const fStart = graph.offsets[u];
  const fEnd = graph.offsets[u + 1];
  for (let i = fStart; i < fEnd; i++) {
    const edgeId = graph.edgeIds[i];
    if (hasFlags && !isEdgeAllowedForProfile(graph.edgeFlags[edgeId], profile)) {
      continue;
    }
    const rawSpeed = graph.speeds[i];
    const speed =
      !Number.isFinite(rawSpeed) || rawSpeed <= 0
        ? rawSpeed
        : graph.edgeHighwayCodes && graph.edgeHighwayCodes.length === graph.edgeCount
        ? getEdgeSpeedForProfile(graph, edgeId, profile)
        : rawSpeed;
    visitNeighbor(graph.targets[i], edgeId, graph.lengths[i], speed);
  }

  // Walking can traverse non-motorway oneway streets in reverse
  if (profile === 'walking' && graph.revOffsets && graph.revOffsets.length === graph.nodeCount + 1) {
    const rStart = graph.revOffsets[u];
    const rEnd = graph.revOffsets[u + 1];
    for (let i = rStart; i < rEnd; i++) {
      const edgeId = graph.revEdgeIds[i];
      if (hasFlags && !isEdgeAllowedForProfile(graph.edgeFlags[edgeId], 'walking')) {
        continue;
      }
      // Only traverse in reverse if the edge is one-way (two-way edges already have a forward reverse edge)
      if (hasFlags && (graph.edgeFlags[edgeId] & 1) === 0) {
        continue;
      }
      const speed =
        graph.edgeHighwayCodes && graph.edgeHighwayCodes.length === graph.edgeCount
          ? getEdgeSpeedForProfile(graph, edgeId, 'walking')
          : graph.edgeSpeeds[edgeId];
      visitNeighbor(graph.revSources[i], edgeId, graph.edgeLengths[edgeId], speed);
    }
  }
}

/**
 * Iterates incoming edges (prevNode -> u) allowed for `profile` using reverse CSR adjacency.
 * Supports reverse-direction searches (End -> Start) on directed graphs without violating one-way streets.
 */
export function getReverseEdgesForProfile(
  graph: RoadGraph,
  u: number,
  profile: TravelProfile,
  visitPredecessor: (prevNode: number, edgeId: number, length: number, speed: number) => void
): void {
  const hasFlags = graph.edgeFlags && graph.edgeFlags.length === graph.edgeCount;

  if (graph.revOffsets && graph.revOffsets.length === graph.nodeCount + 1) {
    const rStart = graph.revOffsets[u];
    const rEnd = graph.revOffsets[u + 1];
    for (let i = rStart; i < rEnd; i++) {
      const edgeId = graph.revEdgeIds[i];
      if (hasFlags && !isEdgeAllowedForProfile(graph.edgeFlags[edgeId], profile)) {
        continue;
      }
      const speed =
        graph.edgeHighwayCodes && graph.edgeHighwayCodes.length === graph.edgeCount
          ? getEdgeSpeedForProfile(graph, edgeId, profile)
          : graph.edgeSpeeds[edgeId];
      visitPredecessor(graph.revSources[i], edgeId, graph.edgeLengths[edgeId], speed);
    }
  }

  // Walking can traverse non-motorway one-way streets in contraflow
  if (profile === 'walking') {
    const fStart = graph.offsets[u];
    const fEnd = graph.offsets[u + 1];
    for (let i = fStart; i < fEnd; i++) {
      const edgeId = graph.edgeIds[i];
      if (hasFlags && !isEdgeAllowedForProfile(graph.edgeFlags[edgeId], 'walking')) continue;
      if (hasFlags && (graph.edgeFlags[edgeId] & 1) === 0) continue;
      const speed =
        graph.edgeHighwayCodes && graph.edgeHighwayCodes.length === graph.edgeCount
          ? getEdgeSpeedForProfile(graph, edgeId, 'walking')
          : graph.edgeSpeeds[edgeId];
      visitPredecessor(graph.targets[i], edgeId, graph.lengths[i], speed);
    }
  }
}

/**
 * Reconstructs path in exact Start -> End orientation from forward next-pointers
 * populated during a reverse search originating at endNode.
 */
export function reconstructForwardFromNextEdges(
  graph: RoadGraph,
  startNode: number,
  endNode: number,
  nextNode: Int32Array,
  nextEdge: Int32Array,
  profile: TravelProfile = 'driving'
): {
  pathNodes: Int32Array;
  pathEdges: Int32Array;
  distanceMeters: number;
  travelTimeSeconds: number;
} {
  const nodes: number[] = [startNode];
  const edges: number[] = [];
  let distanceMeters = 0;
  let travelTimeSeconds = 0;

  let curr = startNode;
  let guard = 0;
  while (curr !== endNode && curr !== -1 && guard <= graph.nodeCount) {
    guard++;
    const e = nextEdge[curr];
    const nxt = nextNode[curr];
    if (e === -1 || nxt === -1) break;
    edges.push(e);
    nodes.push(nxt);
    const len = graph.edgeLengths[e];
    const spd =
      graph.edgeHighwayCodes && graph.edgeHighwayCodes.length === graph.edgeCount
        ? getEdgeSpeedForProfile(graph, e, profile)
        : graph.edgeSpeeds[e];
    if (Number.isFinite(len) && len >= 0) {
      distanceMeters += len;
      if (Number.isFinite(spd) && spd > 0) {
        travelTimeSeconds += len / spd;
      }
    }
    curr = nxt;
  }

  return {
    pathNodes: new Int32Array(nodes),
    pathEdges: new Int32Array(edges),
    distanceMeters,
    travelTimeSeconds,
  };
}

export function reconstructGraphPath(
  graph: RoadGraph,
  startNode: number,
  endNode: number,
  parentNode: Int32Array,
  parentEdge: Int32Array,
  profile: TravelProfile = 'driving'
): {
  pathNodes: Int32Array;
  pathEdges: Int32Array;
  distanceMeters: number;
  travelTimeSeconds: number;
} {
  const nodes: number[] = [];
  const edges: number[] = [];
  let distanceMeters = 0;
  let travelTimeSeconds = 0;

  let curr = endNode;
  while (curr !== startNode && curr !== -1) {
    nodes.push(curr);
    const e = parentEdge[curr];
    if (e !== -1) {
      edges.push(e);
      const len = graph.edgeLengths[e];
      const spd =
        graph.edgeHighwayCodes && graph.edgeHighwayCodes.length === graph.edgeCount
          ? getEdgeSpeedForProfile(graph, e, profile)
          : graph.edgeSpeeds[e];
      if (Number.isFinite(len) && len >= 0) {
        distanceMeters += len;
        if (Number.isFinite(spd) && spd > 0) {
          travelTimeSeconds += len / spd;
        }
      }
    }
    curr = parentNode[curr];
  }
  nodes.push(startNode);

  nodes.reverse();
  edges.reverse();

  return {
    pathNodes: new Int32Array(nodes),
    pathEdges: new Int32Array(edges),
    distanceMeters,
    travelTimeSeconds,
  };
}

export function finalizeGraphRun(
  collector: EventCollector,
  graph: RoadGraph,
  startNode: number,
  endNode: number,
  found: boolean,
  parentNode: Int32Array,
  parentEdge: Int32Array,
  visitedNodeCount: number,
  exploredEdgeCount: number,
  mode: GraphCostMode,
  startTime: number,
  profile: TravelProfile = 'driving'
): GraphRun {
  const finishedEvents = collector.finish();
  const reconstructed =
    found || startNode === endNode
      ? reconstructGraphPath(graph, startNode, endNode, parentNode, parentEdge, profile)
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
    explorationDirection: 'forward',
  };
}
