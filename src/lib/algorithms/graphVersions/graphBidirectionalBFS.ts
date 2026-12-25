import { RecordingLevel, TravelProfile } from '@/domain/types';
import {
  RoadGraph,
  areNodesReachableUndirected,
  getEdgeSpeedForProfile,
} from '@/lib/data/buildGraph';
import {
  CandidateRouteSnapshot,
  EventCollector,
  GraphCostMode,
  GraphRun,
  GraphSearchOptions,
  MeetingEventSnapshot,
} from './types';
import {
  buildBidirectionalCandidateSnapshot,
  createEmptyGraphRun,
  createTrivialGraphRun,
  getNeighborEdgesForProfile,
  getReverseEdgesForProfile,
  isValidGraphQuery,
  nowMs,
  runExtendedPostOptimalitySweep,
} from './graphShared';

export function runGraphBidirectionalBFS(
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
  const balancedLayers =
    options?.balancedBidirectional ?? explorationMode === 'deep';

  if (!isValidGraphQuery(graph, startNode, endNode)) {
    return createEmptyGraphRun(mode, nowMs() - startTime, profile);
  }
  if (startNode === endNode) {
    return {
      ...createTrivialGraphRun(startNode, mode, startTime, profile),
      explorationDirection: 'bidirectional',
      explorationMode,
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
      explorationMode,
      meetingNode: -1,
      meetingEdge: -1,
    };
  }

  const collector = new EventCollector(
    Math.min(100000, Math.max(1024, graph.edgeCount * 2)),
    recordingLevel
  );
  const visitedF = new Uint8Array(graph.nodeCount);
  const visitedB = new Uint8Array(graph.nodeCount);
  const distF = new Int32Array(graph.nodeCount).fill(-1);
  const distB = new Int32Array(graph.nodeCount).fill(-1);
  const parentNodeF = new Int32Array(graph.nodeCount).fill(-1);
  const parentEdgeF = new Int32Array(graph.nodeCount).fill(-1);
  const nextNodeB = new Int32Array(graph.nodeCount).fill(-1);
  const nextEdgeB = new Int32Array(graph.nodeCount).fill(-1);
  const exploredEdges = new Uint8Array(graph.edgeCount);

  let frontierF: number[] = [startNode];
  let frontierB: number[] = [endNode];
  visitedF[startNode] = 1;
  visitedB[endNode] = 1;
  distF[startNode] = 0;
  distB[endNode] = 0;

  let visitedNodeCount = 0;
  let exploredEdgeCount = 0;
  let forwardExploredCount = 0;
  let reverseExploredCount = 0;
  let bestHops = Infinity;
  let meetNode = -1;
  let meetEdge = -1;
  let layerTurn = 0;

  const candidateRoutes: CandidateRouteSnapshot[] = [];
  const meetingEvents: MeetingEventSnapshot[] = [];

  const recordCandidate = (
    mNode: number,
    mEdge: number,
    hops: number,
    improved: boolean
  ) => {
    if (meetingEvents.length < 80) {
      meetingEvents.push({
        eventIndex: collector.count,
        nodeId: mNode,
        edgeId: mEdge,
        cost: hops,
        improved,
      });
    }
    if (improved && candidateRoutes.length < 24) {
      const snap = buildBidirectionalCandidateSnapshot({
        graph,
        startNode,
        endNode,
        meetNode: mNode,
        parentNodeF,
        parentEdgeF,
        nextNodeB,
        nextEdgeB,
        profile,
        cost: hops,
        eventIndex: collector.count,
      });
      if (snap) candidateRoutes.push(snap);
    }
  };

  while (frontierF.length > 0 && frontierB.length > 0 && !Number.isFinite(bestHops)) {
    const expandForward = balancedLayers
      ? layerTurn % 2 === 0
      : frontierF.length <= frontierB.length;
    layerTurn++;
    const layer = expandForward ? frontierF : frontierB;
    const nextLayer: number[] = [];

    for (let i = 0; i < layer.length; i++) {
      const u = layer[i];
      visitedNodeCount++;

      if (expandForward) {
        if (parentEdgeF[u] !== -1) {
          collector.record(parentEdgeF[u], parentNodeF[u], u, 0, 1.0, 0, distF[u], distF[u]);
          forwardExploredCount++;
        }
        getNeighborEdgesForProfile(graph, u, profile, (v, eid) => {
          if (visitedF[v]) return;
          visitedF[v] = 1;
          distF[v] = distF[u] + 1;
          parentNodeF[v] = u;
          parentEdgeF[v] = eid;
          nextLayer.push(v);
          collector.record(eid, u, v, 1, 1.0, 0, distF[v], distF[v]);
          if (exploredEdges[eid] === 0) {
            exploredEdges[eid] = 1;
            exploredEdgeCount++;
          }
          if (visitedB[v]) {
            const totalHops = distF[v] + distB[v];
            if (totalHops < bestHops) {
              bestHops = totalHops;
              meetNode = v;
              meetEdge = eid;
              recordCandidate(v, eid, totalHops, true);
            } else {
              recordCandidate(v, eid, totalHops, false);
            }
          }
        });
      } else {
        if (nextEdgeB[u] !== -1) {
          collector.record(nextEdgeB[u], nextNodeB[u], u, 0, 1.0, 1, distB[u], distB[u]);
          reverseExploredCount++;
        }
        getReverseEdgesForProfile(graph, u, profile, (prev, eid) => {
          if (visitedB[prev]) return;
          visitedB[prev] = 1;
          distB[prev] = distB[u] + 1;
          nextNodeB[prev] = u;
          nextEdgeB[prev] = eid;
          nextLayer.push(prev);
          collector.record(eid, u, prev, 1, 1.0, 1, distB[prev], distB[prev]);
          if (exploredEdges[eid] === 0) {
            exploredEdges[eid] = 1;
            exploredEdgeCount++;
          }
          if (visitedF[prev]) {
            const totalHops = distF[prev] + distB[prev];
            if (totalHops < bestHops) {
              bestHops = totalHops;
              meetNode = prev;
              meetEdge = eid;
              recordCandidate(prev, eid, totalHops, true);
            } else {
              recordCandidate(prev, eid, totalHops, false);
            }
          }
        });
      }

      // In efficient mode we can break once a valid layer intersection is found; in deep mode finish the symmetric layer!
      if (!balancedLayers && meetNode !== -1) break;
    }

    if (expandForward) frontierF = nextLayer;
    else frontierB = nextLayer;
  }

  const optimalEstablishedAtEvent = collector.count;
  if (candidateRoutes.length > 0) {
    candidateRoutes[candidateRoutes.length - 1].isOptimalProof = true;
  }

  let extendedExplorationStartEvent: number | undefined;
  if (
    explorationMode === 'deep' &&
    meetNode !== -1 &&
    (options?.extendedExplorationPercent ?? 0) > 0
  ) {
    extendedExplorationStartEvent = collector.count;
    const extF = runExtendedPostOptimalitySweep({
      graph,
      profile,
      collector,
      exploredEdges,
      visitedNodes: new Uint8Array(visitedF),
      seedFrontier: frontierF.length > 0 ? frontierF : [meetNode],
      extendedPercent: (options?.extendedExplorationPercent ?? 0) * 0.5,
      direction: 0,
    });
    const extB = runExtendedPostOptimalitySweep({
      graph,
      profile,
      collector,
      exploredEdges,
      visitedNodes: new Uint8Array(visitedB),
      seedFrontier: frontierB.length > 0 ? frontierB : [meetNode],
      extendedPercent: (options?.extendedExplorationPercent ?? 0) * 0.5,
      direction: 1,
    });
    visitedNodeCount += extF.addedVisitedNodes + extB.addedVisitedNodes;
    exploredEdgeCount += extF.addedExploredEdges + extB.addedExploredEdges;
    forwardExploredCount += extF.addedExploredEdges;
    reverseExploredCount += extB.addedExploredEdges;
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
      forwardExploredCount,
      reverseExploredCount,
      distanceMeters: 0,
      travelTimeSeconds: 0,
      runtimeMs: nowMs() - startTime,
      mode,
      profile,
      explorationDirection: 'bidirectional',
      explorationMode,
      meetingNode: -1,
      meetingEdge: -1,
      candidateRoutes,
      meetingEvents,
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
    forwardExploredCount,
    reverseExploredCount,
    distanceMeters,
    travelTimeSeconds,
    runtimeMs: nowMs() - startTime,
    mode,
    profile,
    explorationDirection: 'bidirectional',
    explorationMode,
    meetingNode: meetNode,
    meetingEdge: meetEdge,
    optimalEstablishedAtEvent,
    extendedExplorationStartEvent,
    candidateRoutes,
    meetingEvents,
  };
}
