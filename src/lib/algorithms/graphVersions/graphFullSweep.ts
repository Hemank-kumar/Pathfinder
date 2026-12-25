import { ExplorationDirection, RecordingLevel, TravelProfile } from '@/domain/types';
import { RoadGraph } from '@/lib/data/buildGraph';
import { EventCollector, GraphCostMode, GraphRun } from './types';
import {
  countReachableNetwork,
  createEmptyGraphRun,
  getNeighborEdgesForProfile,
  getReverseEdgesForProfile,
  nowMs,
} from './graphShared';
import { runGraphDijkstra } from './graphDijkstra';
import { runGraphBFS } from './graphBFS';
import { runGraphBidirectionalDijkstra } from './graphBidirectionalDijkstra';

/**
 * Full-Component Network Sweep ('full_bfs' | 'full_dfs').
 *
 * Contract:
 * - Goal: traverse the entire reachable connected component from `startNode`
 *   respecting `travelProfile` access restrictions and contraflow rules.
 * - Records every reachable edge once into `run.edgeIds` (including closing loop/cross edges).
 * - When called without a distinct destination, preserves `pathNodes/pathEdges` empty (`distanceMeters = 0`).
 * - Mode C (`runGraphFullNetworkExploration`) explores all reachable eligible roads AND computes/preserves
 *   the mathematically optimal route between `startNode` and `endNode`.
 */
export function runGraphFullSweep(
  graph: RoadGraph,
  startNode: number,
  variant: 'full_bfs' | 'full_dfs' = 'full_bfs',
  mode: GraphCostMode = 'shortest',
  profile: TravelProfile = 'driving',
  recordingLevel: RecordingLevel = 'full'
): GraphRun {
  const startTime = nowMs();

  if (
    !graph ||
    graph.nodeCount <= 0 ||
    graph.offsets.length < graph.nodeCount + 1 ||
    !Number.isInteger(startNode) ||
    startNode < 0 ||
    startNode >= graph.nodeCount
  ) {
    return createEmptyGraphRun(mode, nowMs() - startTime, profile);
  }

  const collector = new EventCollector(
    Math.min(150_000, Math.max(1024, graph.edgeCount)),
    recordingLevel
  );
  const visited = new Uint8Array(graph.nodeCount);
  const queuedOrStacked = new Uint8Array(graph.nodeCount);
  const exploredEdges = new Uint8Array(graph.edgeCount);

  const frontier: number[] = [startNode];
  queuedOrStacked[startNode] = 1;

  let head = 0;
  let visitedNodeCount = 0;
  let exploredEdgeCount = 0;

  while (variant === 'full_bfs' ? head < frontier.length : frontier.length > 0) {
    const u = variant === 'full_bfs' ? frontier[head++] : frontier.pop()!;
    if (visited[u]) continue;
    visited[u] = 1;
    visitedNodeCount++;

    getNeighborEdgesForProfile(graph, u, profile, (v, edgeId) => {
      if (exploredEdges[edgeId] === 0) {
        exploredEdges[edgeId] = 1;
        exploredEdgeCount++;
        collector.record(edgeId, u, v, 0, 1.0);
      }

      if (!visited[v] && !queuedOrStacked[v]) {
        queuedOrStacked[v] = 1;
        frontier.push(v);
      }
    });
  }

  const reachableStats = countReachableNetwork(graph, startNode, profile);
  const networkCoveragePercent =
    reachableStats.reachableEdgeCount > 0
      ? Math.min(100, Math.round((exploredEdgeCount / reachableStats.reachableEdgeCount) * 100))
      : 100;

  const finished = collector.finish();
  return {
    ...finished,
    pathNodes: new Int32Array(0),
    pathEdges: new Int32Array(0),
    found: exploredEdgeCount > 0,
    visitedNodeCount,
    exploredEdgeCount,
    forwardExploredCount: exploredEdgeCount,
    reverseExploredCount: 0,
    reachableNodeCount: reachableStats.reachableNodeCount,
    reachableEdgeCount: reachableStats.reachableEdgeCount,
    networkCoveragePercent,
    distanceMeters: 0,
    travelTimeSeconds: 0,
    runtimeMs: nowMs() - startTime,
    mode,
    profile,
    explorationMode: 'full_network',
  };
}

/**
 * MODE C — Full Network Exploration with Destination Route Preservation.
 * Traverses the complete reachable eligible network (honoring one-way roads, profile
 * flags, and bidirectional waves when selected) without stopping early at `endNode`,
 * while preserving the exact optimal route calculated for the chosen objective.
 */
export function runGraphFullNetworkExploration(
  graph: RoadGraph,
  baseAlgorithm: string,
  startNode: number,
  endNode: number,
  mode: GraphCostMode = 'shortest',
  profile: TravelProfile = 'driving',
  recordingLevel: RecordingLevel = 'full',
  explorationDirection: ExplorationDirection = 'forward'
): GraphRun {
  const startTime = nowMs();
  if (
    !graph ||
    graph.nodeCount <= 0 ||
    !Number.isInteger(startNode) ||
    startNode < 0 ||
    startNode >= graph.nodeCount
  ) {
    return createEmptyGraphRun(mode, nowMs() - startTime, profile);
  }

  const hasDistinctEnd =
    Number.isInteger(endNode) && endNode >= 0 && endNode < graph.nodeCount && endNode !== startNode;

  // 1. Compute the genuine optimal/reference route cleanly in recordingLevel: 'none'
  const exactRouteRun = !hasDistinctEnd
    ? null
    : baseAlgorithm === 'bfs' || baseAlgorithm === 'bidirectional_bfs'
    ? runGraphBFS(graph, startNode, endNode, mode, profile, 'none')
    : explorationDirection === 'bidirectional'
    ? runGraphBidirectionalDijkstra(graph, startNode, endNode, mode, profile, 'none')
    : runGraphDijkstra(graph, startNode, endNode, mode, profile, 'none');

  // 2. Traverse every reachable eligible state cleanly
  const collector = new EventCollector(
    Math.min(200_000, Math.max(1024, graph.edgeCount * 2)),
    recordingLevel
  );
  const visitedF = new Uint8Array(graph.nodeCount);
  const visitedB = new Uint8Array(graph.nodeCount);
  const queuedF = new Uint8Array(graph.nodeCount);
  const queuedB = new Uint8Array(graph.nodeCount);
  const exploredEdges = new Uint8Array(graph.edgeCount);

  const isReverseOnly = explorationDirection === 'reverse' && hasDistinctEnd;
  const isBidir = explorationDirection === 'bidirectional' && hasDistinctEnd;
  const isDfs = baseAlgorithm === 'dfs' || baseAlgorithm === 'full_dfs';

  const frontierF: number[] = isReverseOnly ? [] : [startNode];
  const frontierB: number[] = isReverseOnly || isBidir ? [endNode] : [];
  if (!isReverseOnly) queuedF[startNode] = 1;
  if (isReverseOnly || isBidir) queuedB[endNode] = 1;

  let headF = 0;
  let headB = 0;
  let visitedNodeCount = 0;
  let exploredEdgeCount = 0;
  let forwardExploredCount = 0;
  let reverseExploredCount = 0;
  let turn = 0;

  while (
    (isDfs ? frontierF.length > 0 : headF < frontierF.length) ||
    (isDfs ? frontierB.length > 0 : headB < frontierB.length)
  ) {
    const canFwd = isDfs ? frontierF.length > 0 : headF < frontierF.length;
    const canRev = isDfs ? frontierB.length > 0 : headB < frontierB.length;
    const stepForward = canFwd && (!canRev || turn % 2 === 0);
    turn++;

    if (stepForward) {
      const u = isDfs ? frontierF.pop()! : frontierF[headF++];
      if (visitedF[u]) continue;
      visitedF[u] = 1;
      if (!visitedB[u]) visitedNodeCount++;

      getNeighborEdgesForProfile(graph, u, profile, (v, eid) => {
        if (exploredEdges[eid] === 0) {
          exploredEdges[eid] = 1;
          exploredEdgeCount++;
          forwardExploredCount++;
          collector.record(eid, u, v, 0, 1.0, 0);
        }
        if (!visitedF[v] && !queuedF[v]) {
          queuedF[v] = 1;
          frontierF.push(v);
        }
      });
    } else if (canRev) {
      const u = isDfs ? frontierB.pop()! : frontierB[headB++];
      if (visitedB[u]) continue;
      visitedB[u] = 1;
      if (!visitedF[u]) visitedNodeCount++;

      getReverseEdgesForProfile(graph, u, profile, (prev, eid) => {
        if (exploredEdges[eid] === 0) {
          exploredEdges[eid] = 1;
          exploredEdgeCount++;
          reverseExploredCount++;
          collector.record(eid, u, prev, 0, 1.0, 1);
        }
        if (!visitedB[prev] && !queuedB[prev]) {
          queuedB[prev] = 1;
          frontierB.push(prev);
        }
      });
    }
  }

  const reachableStats = countReachableNetwork(
    graph,
    isReverseOnly ? endNode : startNode,
    profile,
    endNode,
    isBidir
  );
  const networkCoveragePercent =
    reachableStats.reachableEdgeCount > 0
      ? Math.min(100, Math.round((exploredEdgeCount / reachableStats.reachableEdgeCount) * 100))
      : 100;

  const finished = collector.finish();
  return {
    ...finished,
    pathNodes: exactRouteRun?.pathNodes ?? new Int32Array(0),
    pathEdges: exactRouteRun?.pathEdges ?? new Int32Array(0),
    found: exactRouteRun ? exactRouteRun.found : exploredEdgeCount > 0,
    visitedNodeCount,
    exploredEdgeCount,
    forwardExploredCount,
    reverseExploredCount,
    reachableNodeCount: reachableStats.reachableNodeCount,
    reachableEdgeCount: reachableStats.reachableEdgeCount,
    networkCoveragePercent,
    distanceMeters: exactRouteRun?.distanceMeters ?? 0,
    travelTimeSeconds: exactRouteRun?.travelTimeSeconds ?? 0,
    runtimeMs: nowMs() - startTime,
    mode,
    profile,
    explorationDirection,
    explorationMode: 'full_network',
    optimalEstablishedAtEvent: finished.edgeIds.length,
    candidateRoutes:
      exactRouteRun && exactRouteRun.found
        ? [
            {
              eventIndex: finished.edgeIds.length,
              cost:
                mode === 'shortest'
                  ? exactRouteRun.distanceMeters
                  : exactRouteRun.travelTimeSeconds,
              distanceMeters: exactRouteRun.distanceMeters,
              travelTimeSeconds: exactRouteRun.travelTimeSeconds,
              pathNodes: Array.from(exactRouteRun.pathNodes),
              pathEdges: Array.from(exactRouteRun.pathEdges),
              isOptimalProof: true,
            },
          ]
        : [],
  };
}
