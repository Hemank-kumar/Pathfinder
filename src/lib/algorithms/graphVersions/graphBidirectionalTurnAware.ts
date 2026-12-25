import { RecordingLevel, TravelProfile } from '@/domain/types';
import {
  RoadGraph,
  getEdgeSpeedForProfile,
  isEdgeAllowedForProfile,
} from '@/lib/data/buildGraph';
import { PriorityQueue } from '@/lib/utils/priorityQueue';
import { compareHeapPriority } from '../gridShared';
import {
  CandidateRouteSnapshot,
  EventCollector,
  GraphCostMode,
  GraphRun,
  GraphSearchOptions,
  MeetingEventSnapshot,
} from './types';
import { nowMs, resolveEdgeCost, runExtendedPostOptimalitySweep } from './graphShared';

/**
 * Turn-restriction-aware bidirectional edge-state search for directed RoadGraphs.
 * Forward search operates on ending edge states eF (cost from startNode to edgeTo[eF]);
 * backward search operates on starting edge states eB (cost from edgeFrom[eB] to endNode).
 * Both directions verify `prohibitedTurns.get(prevEdge)?.has(nextEdge)` independently and
 * at the meeting junction `u = edgeTo[eF] === edgeFrom[eB]`.
 */
export function runTurnAwareBidirectionalWeighted(
  graph: RoadGraph,
  startNode: number,
  endNode: number,
  mode: GraphCostMode,
  profile: TravelProfile,
  recordingLevel: RecordingLevel,
  heuristicF: ((nodeId: number) => number) | null,
  heuristicB: ((nodeId: number) => number) | null,
  options?: GraphSearchOptions
): GraphRun {
  const startTime = nowMs();
  const useHeuristic = heuristicF !== null && heuristicB !== null;
  const explorationMode = options?.explorationMode ?? 'efficient';

  const collector = new EventCollector(
    Math.min(100000, Math.max(1024, graph.edgeCount * 2)),
    recordingLevel
  );

  const gF = new Float64Array(graph.edgeCount).fill(Infinity);
  const gB = new Float64Array(graph.edgeCount).fill(Infinity);
  const parentEdgeF = new Int32Array(graph.edgeCount).fill(-1);
  const childEdgeB = new Int32Array(graph.edgeCount).fill(-1);
  const settledF = new Uint8Array(graph.edgeCount);
  const settledB = new Uint8Array(graph.edgeCount);
  const visitedNodes = new Uint8Array(graph.nodeCount);
  const exploredEdges = new Uint8Array(graph.edgeCount);

  const pqF = new PriorityQueue<number>(compareHeapPriority);
  const pqB = new PriorityQueue<number>(compareHeapPriority);
  const pot = (nodeId: number): number =>
    useHeuristic ? (heuristicF!(nodeId) - heuristicB!(nodeId)) * 0.5 : 0;

  visitedNodes[startNode] = 1;
  visitedNodes[endNode] = 1;
  let visitedNodeCount = startNode === endNode ? 1 : 2;
  let exploredEdgeCount = 0;

  let bestMu = Infinity;
  let meetEdgeF = -1;
  let meetEdgeB = -1;
  let meetingNode = -1;
  let meetingEdge = -1;
  let forwardExploredCount = 0;
  let reverseExploredCount = 0;
  const candidateRoutes: CandidateRouteSnapshot[] = [];
  const meetingEvents: MeetingEventSnapshot[] = [];

  const recordEdgeMeeting = (mNode: number, mEdge: number, candCost: number, improved: boolean, eF: number, eB: number) => {
    if (meetingEvents.length < 80) {
      meetingEvents.push({
        eventIndex: collector.count,
        nodeId: mNode,
        edgeId: mEdge,
        cost: candCost,
        improved,
      });
    }
    if (improved && explorationMode !== 'efficient' && candidateRoutes.length < 24) {
      const fE: number[] = [];
      let cF = eF;
      while (cF !== -1 && fE.length <= graph.edgeCount) {
        fE.push(cF);
        cF = parentEdgeF[cF];
      }
      fE.reverse();
      const bE: number[] = [];
      let cB = eB;
      while (cB !== -1 && bE.length <= graph.edgeCount) {
        bE.push(cB);
        cB = childEdgeB[cB];
      }
      const combinedEdges = [...fE, ...bE];
      const combinedNodes = [startNode];
      let dMeters = 0;
      let tSec = 0;
      for (const eid of combinedEdges) {
        combinedNodes.push(graph.edgeTo[eid]);
        const len = graph.edgeLengths[eid];
        const spd =
          graph.edgeHighwayCodes && graph.edgeHighwayCodes.length === graph.edgeCount
            ? getEdgeSpeedForProfile(graph, eid, profile)
            : graph.edgeSpeeds[eid];
        dMeters += len;
        tSec += len / Math.max(0.1, spd);
      }
      candidateRoutes.push({
        eventIndex: collector.count,
        cost: candCost,
        distanceMeters: dMeters,
        travelTimeSeconds: tSec,
        pathNodes: combinedNodes,
        pathEdges: combinedEdges,
        meetNode: mNode,
      });
    }
  };

  const hasFlags = graph.edgeFlags && graph.edgeFlags.length === graph.edgeCount;

  // Seed outgoing edges from startNode (forward)
  for (let i = graph.offsets[startNode]; i < graph.offsets[startNode + 1]; i++) {
    const e = graph.edgeIds[i];
    if (hasFlags && !isEdgeAllowedForProfile(graph.edgeFlags[e], profile)) continue;
    const v = graph.targets[i];
    const spd =
      graph.edgeHighwayCodes && graph.edgeHighwayCodes.length === graph.edgeCount
        ? getEdgeSpeedForProfile(graph, e, profile)
        : graph.speeds[i];
    const cost = resolveEdgeCost(graph.lengths[i], spd, mode);
    if (cost < gF[e]) {
      gF[e] = cost;
      const h = heuristicF ? heuristicF(v) : 0;
      const key = cost + pot(v);
      pqF.push(e, key, h);
      collector.record(e, startNode, v, 1, 1.0, 0, cost, cost + h);
      if (exploredEdges[e] === 0) {
        exploredEdges[e] = 1;
        exploredEdgeCount++;
      }
      if (v === endNode && cost < bestMu) {
        bestMu = cost;
        meetEdgeF = e;
        meetEdgeB = -1;
        meetingNode = endNode;
        meetingEdge = e;
      }
    }
  }

  // Seed incoming edges into endNode (reverse)
  if (graph.revOffsets && graph.revOffsets.length === graph.nodeCount + 1) {
    for (let i = graph.revOffsets[endNode]; i < graph.revOffsets[endNode + 1]; i++) {
      const e = graph.revEdgeIds[i];
      if (hasFlags && !isEdgeAllowedForProfile(graph.edgeFlags[e], profile)) continue;
      const prev = graph.revSources[i];
      const spd =
        graph.edgeHighwayCodes && graph.edgeHighwayCodes.length === graph.edgeCount
          ? getEdgeSpeedForProfile(graph, e, profile)
          : graph.edgeSpeeds[e];
      const cost = resolveEdgeCost(graph.edgeLengths[e], spd, mode);
      if (cost < gB[e]) {
        gB[e] = cost;
        const h = heuristicB ? heuristicB(prev) : 0;
        const key = cost - pot(prev);
        pqB.push(e, key, h);
        collector.record(e, endNode, prev, 1, 1.0, 1, cost, cost + h);
        if (exploredEdges[e] === 0) {
          exploredEdges[e] = 1;
          exploredEdgeCount++;
        }
        if (prev === startNode && cost < bestMu) {
          bestMu = cost;
          meetEdgeF = -1;
          meetEdgeB = e;
          meetingNode = startNode;
          meetingEdge = e;
        }
      }
    }
  }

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

    // With consistent balanced potentials (or zero potentials for Dijkstra),
    // keyF(e) + keyB(e') cancels at any meeting junction u: stop iff topF + topB >= bestMu.
    if (topF + topB >= bestMu) {
      break;
    }

    const expandForward = topF <= topB;

    if (expandForward) {
      const eF = pqF.pop()!;
      if (settledF[eF]) continue;
      settledF[eF] = 1;

      const u = graph.edgeTo[eF];
      if (visitedNodes[u] === 0) {
        visitedNodes[u] = 1;
        visitedNodeCount++;
      }
      const hSettled = heuristicF ? heuristicF(u) : 0;
      collector.record(eF, graph.edgeFrom[eF], u, 0, 1.0, 0, gF[eF], gF[eF] + hSettled);
      forwardExploredCount++;

      if (u === endNode && gF[eF] < bestMu) {
        bestMu = gF[eF];
        meetEdgeF = eF;
        meetEdgeB = -1;
        meetingNode = u;
        meetingEdge = eF;
        recordEdgeMeeting(u, eF, bestMu, true, eF, -1);
      }

      const prohibited = graph.prohibitedTurns.get(eF);
      for (let i = graph.offsets[u]; i < graph.offsets[u + 1]; i++) {
        const nextEdge = graph.edgeIds[i];
        if (hasFlags && !isEdgeAllowedForProfile(graph.edgeFlags[nextEdge], profile)) continue;
        if (prohibited && prohibited.has(nextEdge)) continue;

        if (gB[nextEdge] < Infinity) {
          const total = gF[eF] + gB[nextEdge];
          if (total < bestMu) {
            bestMu = total;
            meetEdgeF = eF;
            meetEdgeB = nextEdge;
            meetingNode = u;
            meetingEdge = nextEdge;
            recordEdgeMeeting(u, nextEdge, total, true, eF, nextEdge);
          } else {
            recordEdgeMeeting(u, nextEdge, total, false, eF, nextEdge);
          }
        }

        if (settledF[nextEdge]) continue;
        const v = graph.targets[i];
        const spd =
          graph.edgeHighwayCodes && graph.edgeHighwayCodes.length === graph.edgeCount
            ? getEdgeSpeedForProfile(graph, nextEdge, profile)
            : graph.speeds[i];
        const cost = resolveEdgeCost(graph.lengths[i], spd, mode);
        const cand = gF[eF] + cost;
        if (cand < gF[nextEdge]) {
          gF[nextEdge] = cand;
          parentEdgeF[nextEdge] = eF;
          const h = heuristicF ? heuristicF(v) : 0;
          const key = cand + pot(v);
          pqF.push(nextEdge, key, h);
          collector.record(nextEdge, u, v, 1, 1.0, 0, cand, cand + h);
          if (exploredEdges[nextEdge] === 0) {
            exploredEdges[nextEdge] = 1;
            exploredEdgeCount++;
          }
        }
      }
    } else {
      const eB = pqB.pop()!;
      if (settledB[eB]) continue;
      settledB[eB] = 1;

      const u = graph.edgeFrom[eB];
      if (visitedNodes[u] === 0) {
        visitedNodes[u] = 1;
        visitedNodeCount++;
      }
      const hSettled = heuristicB ? heuristicB(u) : 0;
      collector.record(eB, graph.edgeTo[eB], u, 0, 1.0, 1, gB[eB], gB[eB] + hSettled);
      reverseExploredCount++;

      if (u === startNode && gB[eB] < bestMu) {
        bestMu = gB[eB];
        meetEdgeF = -1;
        meetEdgeB = eB;
        meetingNode = u;
        meetingEdge = eB;
        recordEdgeMeeting(u, eB, bestMu, true, -1, eB);
      }

      if (graph.revOffsets && graph.revOffsets.length === graph.nodeCount + 1) {
        for (let i = graph.revOffsets[u]; i < graph.revOffsets[u + 1]; i++) {
          const prevEdge = graph.revEdgeIds[i];
          if (hasFlags && !isEdgeAllowedForProfile(graph.edgeFlags[prevEdge], profile)) continue;
          const prohibitedFromPrev = graph.prohibitedTurns.get(prevEdge);
          if (prohibitedFromPrev && prohibitedFromPrev.has(eB)) continue;

          if (gF[prevEdge] < Infinity) {
            const total = gF[prevEdge] + gB[eB];
            if (total < bestMu) {
              bestMu = total;
              meetEdgeF = prevEdge;
              meetEdgeB = eB;
              meetingNode = u;
              meetingEdge = eB;
              recordEdgeMeeting(u, eB, total, true, prevEdge, eB);
            } else {
              recordEdgeMeeting(u, eB, total, false, prevEdge, eB);
            }
          }

          if (settledB[prevEdge]) continue;
          const prevNode = graph.revSources[i];
          const spd =
            graph.edgeHighwayCodes && graph.edgeHighwayCodes.length === graph.edgeCount
              ? getEdgeSpeedForProfile(graph, prevEdge, profile)
              : graph.edgeSpeeds[prevEdge];
          const cost = resolveEdgeCost(graph.edgeLengths[prevEdge], spd, mode);
          const cand = gB[eB] + cost;
          if (cand < gB[prevEdge]) {
            gB[prevEdge] = cand;
            childEdgeB[prevEdge] = eB;
            const h = heuristicB ? heuristicB(prevNode) : 0;
            const key = cand - pot(prevNode);
            pqB.push(prevEdge, key, h);
            collector.record(prevEdge, u, prevNode, 1, 1.0, 1, cand, cand + h);
            if (exploredEdges[prevEdge] === 0) {
              exploredEdges[prevEdge] = 1;
              exploredEdgeCount++;
            }
          }
        }
      }
    }
  }

  const optimalEstablishedAtEvent = collector.count;
  if (candidateRoutes.length > 0) {
    candidateRoutes[candidateRoutes.length - 1].isOptimalProof = true;
  }

  let extendedExplorationStartEvent: number | undefined;
  if (
    explorationMode === 'deep' &&
    (meetEdgeF !== -1 || meetEdgeB !== -1) &&
    (options?.extendedExplorationPercent ?? 0) > 0
  ) {
    extendedExplorationStartEvent = collector.count;
    const seedNodes = meetingNode >= 0 ? [meetingNode] : [startNode, endNode];
    const ext = runExtendedPostOptimalitySweep({
      graph,
      profile,
      collector,
      exploredEdges,
      visitedNodes: new Uint8Array(visitedNodes),
      seedFrontier: seedNodes,
      extendedPercent: options?.extendedExplorationPercent ?? 0,
      direction: 0,
    });
    visitedNodeCount += ext.addedVisitedNodes;
    exploredEdgeCount += ext.addedExploredEdges;
    forwardExploredCount += ext.addedExploredEdges;
  }

  const finishedEvents = collector.finish();
  if ((meetEdgeF === -1 && meetEdgeB === -1) || !Number.isFinite(bestMu)) {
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

  const frontEdges: number[] = [];
  let cF = meetEdgeF;
  while (cF !== -1) {
    frontEdges.push(cF);
    cF = parentEdgeF[cF];
  }
  frontEdges.reverse();

  const backEdges: number[] = [];
  let cB = meetEdgeB;
  while (cB !== -1) {
    backEdges.push(cB);
    cB = childEdgeB[cB];
  }

  const pathEdges = [...frontEdges, ...backEdges];
  const pathNodes: number[] = [startNode];
  let distanceMeters = 0;
  let travelTimeSeconds = 0;

  for (const eid of pathEdges) {
    pathNodes.push(graph.edgeTo[eid]);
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
    pathNodes: new Int32Array(pathNodes),
    pathEdges: new Int32Array(pathEdges),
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
    meetingNode,
    meetingEdge,
    optimalEstablishedAtEvent,
    extendedExplorationStartEvent,
    candidateRoutes,
    meetingEvents,
  };
}
