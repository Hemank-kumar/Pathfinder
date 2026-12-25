import { TravelProfile } from '@/domain/types';
import {
  RoadGraph,
  getEdgeSpeedForProfile,
  getProfileMaxSpeedMs,
  isEdgeAllowedForProfile,
} from '@/lib/data/buildGraph';
import { EventCollector, GraphCostMode, GraphRun, CandidateRouteSnapshot } from './types';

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

/**
 * Computes the true highest travel speed (m/s) across all edges traversable under `profile`
 * so fastest-time heuristics `h(v) = haversine(v, target) / maxSpeed` remain strictly admissible.
 */
export function resolveGraphMaxSpeedMs(
  graph: RoadGraph,
  profile: TravelProfile
): number {
  let maxSpeed = getProfileMaxSpeedMs(graph, profile);
  const hasCodes =
    graph.edgeHighwayCodes && graph.edgeHighwayCodes.length === graph.edgeCount;
  const hasFlags = graph.edgeFlags && graph.edgeFlags.length === graph.edgeCount;

  for (let eid = 0; eid < graph.edgeCount; eid++) {
    if (hasFlags && !isEdgeAllowedForProfile(graph.edgeFlags[eid], profile)) continue;
    const spd = hasCodes
      ? getEdgeSpeedForProfile(graph, eid, profile)
      : graph.edgeSpeeds[eid];
    if (Number.isFinite(spd) && spd > maxSpeed) {
      maxSpeed = spd;
    }
  }
  return Math.max(0.1, maxSpeed);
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

/**
 * Counts all nodes and directed edges reachable from `startNode` under `profile`
 * without violating one-way or access restrictions. Used to report accurate network
 * coverage percentages and budget optional Deep post-optimality exploration.
 */
export function countReachableNetwork(
  graph: RoadGraph,
  startNode: number,
  profile: TravelProfile,
  endNode: number = -1,
  includeReverseFromEnd: boolean = false
): { reachableNodeCount: number; reachableEdgeCount: number } {
  if (!graph || graph.nodeCount <= 0 || startNode < 0 || startNode >= graph.nodeCount) {
    return { reachableNodeCount: 0, reachableEdgeCount: 0 };
  }
  const seenNodes = new Uint8Array(graph.nodeCount);
  const seenEdges = new Uint8Array(graph.edgeCount);
  const queue: number[] = [startNode];
  seenNodes[startNode] = 1;
  let head = 0;
  let reachableNodeCount = 0;
  let reachableEdgeCount = 0;

  while (head < queue.length) {
    const u = queue[head++];
    reachableNodeCount++;
    getNeighborEdgesForProfile(graph, u, profile, (v, eid) => {
      if (seenEdges[eid] === 0) {
        seenEdges[eid] = 1;
        reachableEdgeCount++;
      }
      if (seenNodes[v] === 0) {
        seenNodes[v] = 1;
        queue.push(v);
      }
    });
  }

  if (includeReverseFromEnd && endNode >= 0 && endNode < graph.nodeCount) {
    const revSeenNodes = new Uint8Array(graph.nodeCount);
    const revQueue: number[] = [endNode];
    revSeenNodes[endNode] = 1;
    let rHead = 0;
    while (rHead < revQueue.length) {
      const u = revQueue[rHead++];
      if (seenNodes[u] === 0) {
        seenNodes[u] = 1;
        reachableNodeCount++;
      }
      getReverseEdgesForProfile(graph, u, profile, (prev, eid) => {
        if (seenEdges[eid] === 0) {
          seenEdges[eid] = 1;
          reachableEdgeCount++;
        }
        if (revSeenNodes[prev] === 0) {
          revSeenNodes[prev] = 1;
          revQueue.push(prev);
        }
      });
    }
  }

  return { reachableNodeCount, reachableEdgeCount };
}

/**
 * Verifies that every consecutive node and edge in a reconstructed route is continuous,
 * legally traversable under `profile`, and free of prohibited turns.
 */
export function verifyLegalGraphPath(
  graph: RoadGraph,
  pathNodes: Int32Array | number[],
  pathEdges: Int32Array | number[],
  profile: TravelProfile = 'driving'
): { valid: boolean; reason?: string } {
  if (pathNodes.length === 0) {
    return { valid: false, reason: 'Empty pathNodes' };
  }
  if (pathNodes.length !== pathEdges.length + 1) {
    return {
      valid: false,
      reason: `Node count (${pathNodes.length}) must equal edge count + 1 (${pathEdges.length + 1})`,
    };
  }
  const hasFlags = graph.edgeFlags && graph.edgeFlags.length === graph.edgeCount;
  const checkTurns =
    profile !== 'walking' && graph.prohibitedTurns && graph.prohibitedTurns.size > 0;

  for (let i = 0; i < pathEdges.length; i++) {
    const eid = pathEdges[i];
    const u = pathNodes[i];
    const v = pathNodes[i + 1];
    if (eid < 0 || eid >= graph.edgeCount) {
      return { valid: false, reason: `Out-of-bounds edgeId ${eid}` };
    }
    if (hasFlags && !isEdgeAllowedForProfile(graph.edgeFlags[eid], profile)) {
      return { valid: false, reason: `Edge ${eid} disallowed for profile ${profile}` };
    }
    const directMatch = graph.edgeFrom[eid] === u && graph.edgeTo[eid] === v;
    const walkingContraflowMatch =
      profile === 'walking' &&
      hasFlags &&
      (graph.edgeFlags[eid] & 1) !== 0 &&
      graph.edgeTo[eid] === u &&
      graph.edgeFrom[eid] === v;
    if (!directMatch && !walkingContraflowMatch) {
      return {
        valid: false,
        reason: `Discontinuous edge ${eid} (${graph.edgeFrom[eid]}->${graph.edgeTo[eid]}) vs path step ${u}->${v}`,
      };
    }
    if (checkTurns && i > 0) {
      const prevEid = pathEdges[i - 1];
      const prohibited = graph.prohibitedTurns.get(prevEid);
      if (prohibited && prohibited.has(eid)) {
        return {
          valid: false,
          reason: `Prohibited turn from edge ${prevEid} to edge ${eid}`,
        };
      }
    }
  }
  return { valid: true };
}

/**
 * Helper to record an additive Deep-mode extended exploration tail from frontier nodes
 * strictly AFTER optimality has been proven, without altering the final route or cost.
 */
export function runExtendedPostOptimalitySweep(params: {
  graph: RoadGraph;
  profile: TravelProfile;
  collector: EventCollector;
  exploredEdges: Uint8Array;
  visitedNodes: Uint8Array;
  seedFrontier: number[];
  extendedPercent: number;
  direction?: 0 | 1;
}): { addedVisitedNodes: number; addedExploredEdges: number } {
  const {
    graph,
    profile,
    collector,
    exploredEdges,
    visitedNodes,
    seedFrontier,
    extendedPercent,
    direction = 0,
  } = params;

  const pct = Math.max(0, Math.min(100, extendedPercent));
  if (pct <= 0 || seedFrontier.length === 0) {
    return { addedVisitedNodes: 0, addedExploredEdges: 0 };
  }

  let remainingUnexplored = 0;
  for (let i = 0; i < exploredEdges.length; i++) {
    if (exploredEdges[i] === 0) remainingUnexplored++;
  }
  const budgetEdges = Math.max(1, Math.round((remainingUnexplored * pct) / 100));

  const queue: number[] = [];
  const queued = new Uint8Array(graph.nodeCount);
  for (const s of seedFrontier) {
    if (s >= 0 && s < graph.nodeCount && !queued[s]) {
      queued[s] = 1;
      queue.push(s);
    }
  }

  let head = 0;
  let addedVisitedNodes = 0;
  let addedExploredEdges = 0;

  while (head < queue.length && addedExploredEdges < budgetEdges) {
    const u = queue[head++];
    if (visitedNodes[u] === 0) {
      visitedNodes[u] = 1;
      addedVisitedNodes++;
    }

    const stepNeighbor = (v: number, eid: number) => {
      if (addedExploredEdges >= budgetEdges) return;
      if (exploredEdges[eid] === 0) {
        exploredEdges[eid] = 1;
        addedExploredEdges++;
        collector.record(eid, u, v, 0, 1.0, direction);
      }
      if (visitedNodes[v] === 0 && queued[v] === 0) {
        queued[v] = 1;
        queue.push(v);
      }
    };

    if (direction === 1) {
      getReverseEdgesForProfile(graph, u, profile, stepNeighbor);
    } else {
      getNeighborEdgesForProfile(graph, u, profile, stepNeighbor);
    }
  }

  return { addedVisitedNodes, addedExploredEdges };
}

/**
 * Reconstructs a complete Start -> meetNode -> End candidate snapshot for Deep-mode
 * visualization and tracks the best competing path before final termination.
 */
export function buildBidirectionalCandidateSnapshot(params: {
  graph: RoadGraph;
  startNode: number;
  endNode: number;
  meetNode: number;
  parentNodeF: Int32Array;
  parentEdgeF: Int32Array;
  nextNodeB: Int32Array;
  nextEdgeB: Int32Array;
  profile: TravelProfile;
  cost: number;
  eventIndex: number;
  isOptimalProof?: boolean;
}): CandidateRouteSnapshot | null {
  const {
    graph,
    startNode,
    endNode,
    meetNode,
    parentNodeF,
    parentEdgeF,
    nextNodeB,
    nextEdgeB,
    profile,
    cost,
    eventIndex,
    isOptimalProof,
  } = params;

  const fNodes: number[] = [];
  const fEdges: number[] = [];
  const seen = new Uint8Array(graph.nodeCount);

  let curr = meetNode;
  while (curr !== startNode && curr !== -1 && !seen[curr]) {
    seen[curr] = 1;
    fNodes.push(curr);
    if (parentEdgeF[curr] !== -1) fEdges.push(parentEdgeF[curr]);
    curr = parentNodeF[curr];
  }
  if (curr !== startNode) return null;
  fNodes.push(startNode);
  fNodes.reverse();
  fEdges.reverse();

  curr = meetNode;
  let guard = 0;
  while (curr !== endNode && curr !== -1 && guard <= graph.nodeCount) {
    guard++;
    const eid = nextEdgeB[curr];
    const nxt = nextNodeB[curr];
    if (eid === -1 || nxt === -1) break;
    fEdges.push(eid);
    fNodes.push(nxt);
    curr = nxt;
  }
  if (curr !== endNode) return null;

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
    eventIndex,
    cost,
    distanceMeters,
    travelTimeSeconds,
    pathNodes: fNodes,
    pathEdges: fEdges,
    meetNode,
    isOptimalProof,
  };
}
