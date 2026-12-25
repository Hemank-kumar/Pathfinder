import { RecordingLevel, TravelProfile } from '@/domain/types';
import {
  RoadGraph,
  areNodesReachableUndirected,
  getEdgeSpeedForProfile,
  getProfileMaxSpeedMs,
  isEdgeAllowedForProfile,
} from '@/lib/data/buildGraph';
import { haversineDistanceMeters } from '@/lib/data/geo';
import {
  EventCollector,
  GraphCostMode,
  GraphRun,
} from '@/lib/algorithms/graphVersions/types';
import {
  createEmptyGraphRun,
  createTrivialGraphRun,
  getNeighborEdgesForProfile,
  isValidGraphQuery,
  nowMs,
  resolveEdgeCost,
} from '@/lib/algorithms/graphVersions/graphShared';
import { KeyedMinHeap, compareKeys } from './keyedHeap';

export interface EdgeCostUpdate {
  edgeId: number;
  newCost: number;
}

export interface IncrementalReplanResult {
  run: GraphRun;
  expandedNodes: number;
  runtimeMs: number;
}

const COST_EPS = 1e-10;

function valuesEqual(a: number, b: number): boolean {
  if (a === b) return true;
  if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
  return Math.abs(a - b) <= COST_EPS;
}

/**
 * Stateful Lifelong Planning A* (LPA*) solver for RoadGraph.
 * Persists g, rhs, and priority queue across dynamic edge-cost changes.
 */
export class GraphLPAStarSolver {
  private readonly graph: RoadGraph;
  private readonly startNode: number;
  private readonly goalNode: number;
  private readonly mode: GraphCostMode;
  private readonly profile: TravelProfile;
  private readonly g: Float64Array;
  private readonly rhs: Float64Array;
  private readonly edgeCosts: Float64Array;
  private readonly heap: KeyedMinHeap;
  private readonly maxSpeed: number;
  private readonly goalLat: number;
  private readonly goalLng: number;

  constructor(
    graph: RoadGraph,
    startNode: number,
    goalNode: number,
    mode: GraphCostMode = 'shortest',
    profile: TravelProfile = 'driving'
  ) {
    this.graph = graph;
    this.startNode = startNode;
    this.goalNode = goalNode;
    this.mode = mode;
    this.profile = profile;

    this.g = new Float64Array(graph.nodeCount).fill(Infinity);
    this.rhs = new Float64Array(graph.nodeCount).fill(Infinity);
    this.edgeCosts = new Float64Array(graph.edgeCount).fill(Infinity);
    this.heap = new KeyedMinHeap(graph.nodeCount);

    let maxSpd = getProfileMaxSpeedMs(graph, profile);
    if (mode === 'fastest' && profile === 'driving') {
      for (let i = 0; i < graph.speeds.length; i++) {
        if (Number.isFinite(graph.speeds[i]) && graph.speeds[i] > maxSpd) {
          maxSpd = graph.speeds[i];
        }
      }
    }
    this.maxSpeed = maxSpd;
    this.goalLat = graph.nodeLats[goalNode] ?? 0;
    this.goalLng = graph.nodeLngs[goalNode] ?? 0;

    // Initialize base profile edge costs
    const hasFlags = graph.edgeFlags && graph.edgeFlags.length === graph.edgeCount;
    for (let eid = 0; eid < graph.edgeCount; eid++) {
      if (hasFlags && !isEdgeAllowedForProfile(graph.edgeFlags[eid], profile)) {
        this.edgeCosts[eid] = Infinity;
        continue;
      }
      const len = graph.edgeLengths[eid];
      const spd =
        graph.edgeHighwayCodes && graph.edgeHighwayCodes.length === graph.edgeCount
          ? getEdgeSpeedForProfile(graph, eid, profile)
          : graph.edgeSpeeds[eid];
      this.edgeCosts[eid] = resolveEdgeCost(len, spd, mode);
    }

    if (isValidGraphQuery(graph, startNode, goalNode)) {
      this.rhs[startNode] = 0;
      const h = this.heuristic(startNode);
      this.heap.insertOrUpdate(startNode, h, 0);
    }
  }

  private heuristic(u: number): number {
    const dist = haversineDistanceMeters(
      this.graph.nodeLats[u],
      this.graph.nodeLngs[u],
      this.goalLat,
      this.goalLng
    );
    return this.mode === 'shortest' ? dist : dist / this.maxSpeed;
  }

  private calculateKey(u: number): [number, number] {
    const minVal = Math.min(this.g[u], this.rhs[u]);
    return [minVal + this.heuristic(u), minVal];
  }

  private forEachPredecessor(
    u: number,
    fn: (pred: number, edgeId: number) => void
  ): void {
    if (this.graph.revOffsets && this.graph.revOffsets.length === this.graph.nodeCount + 1) {
      for (let i = this.graph.revOffsets[u]; i < this.graph.revOffsets[u + 1]; i++) {
        const eid = this.graph.revEdgeIds[i];
        if (this.edgeCosts[eid] < Infinity) {
          fn(this.graph.revSources[i], eid);
        }
      }
    }
    if (this.profile === 'walking') {
      const hasFlags = this.graph.edgeFlags && this.graph.edgeFlags.length === this.graph.edgeCount;
      for (let i = this.graph.offsets[u]; i < this.graph.offsets[u + 1]; i++) {
        const eid = this.graph.edgeIds[i];
        if (hasFlags && (this.graph.edgeFlags[eid] & 1) === 0) continue;
        if (this.edgeCosts[eid] < Infinity) {
          fn(this.graph.targets[i], eid);
        }
      }
    }
  }

  private forEachSuccessor(
    u: number,
    fn: (succ: number, edgeId: number) => void
  ): void {
    for (let i = this.graph.offsets[u]; i < this.graph.offsets[u + 1]; i++) {
      const eid = this.graph.edgeIds[i];
      if (this.edgeCosts[eid] < Infinity) {
        fn(this.graph.targets[i], eid);
      }
    }
    if (
      this.profile === 'walking' &&
      this.graph.revOffsets &&
      this.graph.revOffsets.length === this.graph.nodeCount + 1
    ) {
      const hasFlags = this.graph.edgeFlags && this.graph.edgeFlags.length === this.graph.edgeCount;
      for (let i = this.graph.revOffsets[u]; i < this.graph.revOffsets[u + 1]; i++) {
        const eid = this.graph.revEdgeIds[i];
        if (hasFlags && (this.graph.edgeFlags[eid] & 1) === 0) continue;
        if (this.edgeCosts[eid] < Infinity) {
          fn(this.graph.revSources[i], eid);
        }
      }
    }
  }

  private updateVertex(u: number): void {
    if (u !== this.startNode) {
      let bestRhs = Infinity;
      this.forEachPredecessor(u, (pred, eid) => {
        const cand = this.g[pred] + this.edgeCosts[eid];
        if (cand < bestRhs) bestRhs = cand;
      });
      this.rhs[u] = bestRhs;
    }

    if (this.heap.contains(u)) {
      this.heap.remove(u);
    }
    if (!valuesEqual(this.g[u], this.rhs[u])) {
      const [k1, k2] = this.calculateKey(u);
      this.heap.insertOrUpdate(u, k1, k2);
    }
  }

  public applyEdgeUpdates(updates: EdgeCostUpdate[]): void {
    const affected = new Set<number>();
    for (const upd of updates) {
      if (upd.edgeId < 0 || upd.edgeId >= this.graph.edgeCount) continue;
      const clamped = Number.isFinite(upd.newCost) && upd.newCost >= 0 ? upd.newCost : Infinity;
      if (this.edgeCosts[upd.edgeId] === clamped) continue;
      this.edgeCosts[upd.edgeId] = clamped;
      affected.add(this.graph.edgeTo[upd.edgeId]);
      if (this.profile === 'walking') {
        affected.add(this.graph.edgeFrom[upd.edgeId]);
      }
    }
    for (const nodeId of affected) {
      this.updateVertex(nodeId);
    }
  }

  public computeShortestPath(recordingLevel: RecordingLevel = 'full'): IncrementalReplanResult {
    const startTime = nowMs();
    if (!isValidGraphQuery(this.graph, this.startNode, this.goalNode)) {
      return {
        run: createEmptyGraphRun(this.mode, nowMs() - startTime, this.profile),
        expandedNodes: 0,
        runtimeMs: nowMs() - startTime,
      };
    }

    if (this.startNode === this.goalNode) {
      return {
        run: createTrivialGraphRun(this.startNode, this.mode, startTime, this.profile),
        expandedNodes: 1,
        runtimeMs: nowMs() - startTime,
      };
    }

    const collector = new EventCollector(
      Math.min(100000, Math.max(1024, this.graph.edgeCount)),
      recordingLevel
    );
    const exploredEdges = new Uint8Array(this.graph.edgeCount);
    let expandedNodes = 0;
    let exploredEdgeCount = 0;

    while (!this.heap.isEmpty()) {
      const topKey = this.heap.topKey();
      const [goalK1, goalK2] = this.calculateKey(this.goalNode);
      if (
        compareKeys(topKey.k1, topKey.k2, goalK1, goalK2) >= 0 &&
        valuesEqual(this.rhs[this.goalNode], this.g[this.goalNode])
      ) {
        break;
      }

      const popped = this.heap.pop()!;
      const u = popped.node;
      expandedNodes++;

      if (this.g[u] > this.rhs[u]) {
        this.g[u] = this.rhs[u];
        this.forEachSuccessor(u, (s, eid) => {
          collector.record(eid, u, s, 1);
          if (exploredEdges[eid] === 0) {
            exploredEdges[eid] = 1;
            exploredEdgeCount++;
          }
          this.updateVertex(s);
        });
      } else {
        this.g[u] = Infinity;
        this.updateVertex(u);
        this.forEachSuccessor(u, (s, eid) => {
          collector.record(eid, u, s, 1);
          if (exploredEdges[eid] === 0) {
            exploredEdges[eid] = 1;
            exploredEdgeCount++;
          }
          this.updateVertex(s);
        });
      }
    }

    const found = Number.isFinite(this.g[this.goalNode]);
    let pathNodes = new Int32Array(0);
    let pathEdges = new Int32Array(0);
    let distanceMeters = 0;
    let travelTimeSeconds = 0;

    if (found) {
      const nodes: number[] = [];
      const edges: number[] = [];
      const seen = new Uint8Array(this.graph.nodeCount);
      let curr = this.goalNode;
      while (curr !== this.startNode && !seen[curr]) {
        seen[curr] = 1;
        nodes.push(curr);
        let bestPred = -1;
        let bestEdge = -1;
        let bestVal = Infinity;

        this.forEachPredecessor(curr, (pred, eid) => {
          const val = this.g[pred] + this.edgeCosts[eid];
          if (val < bestVal) {
            bestVal = val;
            bestPred = pred;
            bestEdge = eid;
          }
        });

        if (bestPred === -1 || bestEdge === -1) break;
        edges.push(bestEdge);
        const len = this.graph.edgeLengths[bestEdge];
        const spd =
          this.graph.edgeHighwayCodes &&
          this.graph.edgeHighwayCodes.length === this.graph.edgeCount
            ? getEdgeSpeedForProfile(this.graph, bestEdge, this.profile)
            : this.graph.edgeSpeeds[bestEdge];
        distanceMeters += len;
        travelTimeSeconds += len / Math.max(0.1, spd);
        curr = bestPred;
      }

      if (curr === this.startNode) {
        nodes.push(this.startNode);
        nodes.reverse();
        edges.reverse();
        pathNodes = new Int32Array(nodes);
        pathEdges = new Int32Array(edges);
      }
    }

    const runtimeMs = nowMs() - startTime;
    const finished = collector.finish();
    return {
      expandedNodes,
      runtimeMs,
      run: {
        ...finished,
        pathNodes,
        pathEdges,
        found: found && pathNodes.length > 0,
        visitedNodeCount: expandedNodes,
        exploredEdgeCount,
        distanceMeters,
        travelTimeSeconds,
        runtimeMs,
        mode: this.mode,
        profile: this.profile,
      },
    };
  }
}

export function runGraphLPAStar(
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
  if (
    graph.componentIds &&
    graph.componentIds.length === graph.nodeCount &&
    !areNodesReachableUndirected(graph, startNode, endNode)
  ) {
    return createEmptyGraphRun(mode, nowMs() - startTime, profile);
  }
  // Keep unused import reference check satisfied
  void getNeighborEdgesForProfile;

  const solver = new GraphLPAStarSolver(graph, startNode, endNode, mode, profile);
  return solver.computeShortestPath(recordingLevel).run;
}
