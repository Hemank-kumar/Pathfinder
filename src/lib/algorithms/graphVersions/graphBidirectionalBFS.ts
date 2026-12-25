import { RecordingLevel, TravelProfile } from '@/domain/types';
import { RoadGraph, areNodesReachableUndirected } from '@/lib/data/buildGraph';
import { EventCollector, GraphCostMode, GraphRun } from './types';
import {
  createEmptyGraphRun,
  createTrivialGraphRun,
  getNeighborEdgesForProfile,
  isValidGraphQuery,
  nowMs,
} from './graphShared';
import { getEdgeSpeedForProfile, isEdgeAllowedForProfile } from '@/lib/data/buildGraph';

function getReverseNeighborEdgesForProfile(
  graph: RoadGraph,
  u: number,
  profile: TravelProfile,
  visit: (prevNode: number, edgeId: number) => void
): void {
  const hasFlags = graph.edgeFlags && graph.edgeFlags.length === graph.edgeCount;

  // Incoming directed edges (prevNode -> u)
  if (graph.revOffsets && graph.revOffsets.length === graph.nodeCount + 1) {
    for (let i = graph.revOffsets[u]; i < graph.revOffsets[u + 1]; i++) {
      const eid = graph.revEdgeIds[i];
      if (hasFlags && !isEdgeAllowedForProfile(graph.edgeFlags[eid], profile)) continue;
      visit(graph.revSources[i], eid);
    }
  }

  // Walking contraflow: outgoing one-way edges can be traversed backwards from target to source
  if (profile === 'walking') {
    for (let i = graph.offsets[u]; i < graph.offsets[u + 1]; i++) {
      const eid = graph.edgeIds[i];
      if (hasFlags && !isEdgeAllowedForProfile(graph.edgeFlags[eid], 'walking')) continue;
      if (hasFlags && (graph.edgeFlags[eid] & 1) === 0) continue;
      visit(graph.targets[i], eid);
    }
  }
}

export function runGraphBidirectionalBFS(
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
  const visitedF = new Uint8Array(graph.nodeCount);
  const visitedB = new Uint8Array(graph.nodeCount);
  const parentNodeF = new Int32Array(graph.nodeCount).fill(-1);
  const parentEdgeF = new Int32Array(graph.nodeCount).fill(-1);
  const nextNodeB = new Int32Array(graph.nodeCount).fill(-1);
  const nextEdgeB = new Int32Array(graph.nodeCount).fill(-1);
  const exploredEdges = new Uint8Array(graph.edgeCount);

  let frontierF: number[] = [startNode];
  let frontierB: number[] = [endNode];
  visitedF[startNode] = 1;
  visitedB[endNode] = 1;

  let visitedNodeCount = 0;
  let exploredEdgeCount = 0;
  let meetNode = -1;

  while (frontierF.length > 0 && frontierB.length > 0 && meetNode === -1) {
    const expandForward = frontierF.length <= frontierB.length;
    const layer = expandForward ? frontierF : frontierB;
    const nextLayer: number[] = [];

    for (let i = 0; i < layer.length; i++) {
      const u = layer[i];
      visitedNodeCount++;

      if (expandForward) {
        if (parentEdgeF[u] !== -1) {
          collector.record(parentEdgeF[u], parentNodeF[u], u, 0);
        }
        getNeighborEdgesForProfile(graph, u, profile, (v, eid) => {
          if (meetNode !== -1 || visitedF[v]) return;
          visitedF[v] = 1;
          parentNodeF[v] = u;
          parentEdgeF[v] = eid;
          nextLayer.push(v);
          collector.record(eid, u, v, 1);
          if (exploredEdges[eid] === 0) {
            exploredEdges[eid] = 1;
            exploredEdgeCount++;
          }
          if (visitedB[v]) {
            meetNode = v;
          }
        });
      } else {
        if (nextEdgeB[u] !== -1) {
          collector.record(nextEdgeB[u], nextNodeB[u], u, 0);
        }
        getReverseNeighborEdgesForProfile(graph, u, profile, (prev, eid) => {
          if (meetNode !== -1 || visitedB[prev]) return;
          visitedB[prev] = 1;
          nextNodeB[prev] = u;
          nextEdgeB[prev] = eid;
          nextLayer.push(prev);
          collector.record(eid, u, prev, 1);
          if (exploredEdges[eid] === 0) {
            exploredEdges[eid] = 1;
            exploredEdgeCount++;
          }
          if (visitedF[prev]) {
            meetNode = prev;
          }
        });
      }
      if (meetNode !== -1) break;
    }

    if (expandForward) frontierF = nextLayer;
    else frontierB = nextLayer;
  }

  const finishedEvents = collector.finish();
  if (meetNode === -1) {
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
