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
  isValidGraphQuery,
  nowMs,
  resolveEdgeCost,
} from '@/lib/algorithms/graphVersions/graphShared';
import { KeyedMinHeap, compareKeys } from './keyedHeap';
import { EdgeCostUpdate, IncrementalReplanResult } from './lpaStar';

const COST_EPS = 1e-10;

function valuesEqual(a: number, b: number): boolean {
  if (a === b) return true;
  if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
  return Math.abs(a - b) <= COST_EPS;
}

/**
 * Stateful D* Lite solver for RoadGraph.
 * Searches backward from goalNode toward startNode and supports incremental edge updates
 * as well as moving startNode (with km key-offset preservation).
 */
export class GraphDStarLiteSolver {
  private readonly graph: RoadGraph;
  private startNode: number;
  private lastStartNode: number;
  private readonly goalNode: number;
  private readonly mode: GraphCostMode;
  private readonly profile: TravelProfile;
  private readonly g: Float64Array;
  private readonly rhs: Float64Array;
  private readonly edgeCosts: Float64Array;
  private readonly heap: KeyedMinHeap;
  private readonly maxSpeed: number;
  private km = 0;

  constructor(
    graph: RoadGraph,
    startNode: number,
    goalNode: number,
    mode: GraphCostMode = 'shortest',
    profile: TravelProfile = 'driving'
  ) {
    this.graph = graph;
    this.startNode = startNode;
    this.lastStartNode = startNode;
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
      this.rhs[goalNode] = 0;
      const h = this.heuristic(startNode, goalNode);
      this.heap.insertOrUpdate(goalNode, h, 0);
    }
  }

  private heuristic(a: number, b: number): number {
    const dist = haversineDistanceMeters(
      this.graph.nodeLats[a],
      this.graph.nodeLngs[a],
      this.graph.nodeLats[b],
      this.graph.nodeLngs[b]
    );
    return this.mode === 'shortest' ? dist : dist / this.maxSpeed;
  }

  private calculateKey(u: number): [number, number] {
    const minVal = Math.min(this.g[u], this.rhs[u]);
    return [minVal + this.heuristic(this.startNode, u) + this.km, minVal];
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

  private updateVertex(u: number): void {
    if (u !== this.goalNode) {
      let bestRhs = Infinity;
      this.forEachSuccessor(u, (succ, eid) => {
        const cand = this.edgeCosts[eid] + this.g[succ];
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

  public moveStart(nextStartNode: number): void {
    if (nextStartNode < 0 || nextStartNode >= this.graph.nodeCount) return;
    this.km += this.heuristic(this.lastStartNode, nextStartNode);
    this.lastStartNode = nextStartNode;
    this.startNode = nextStartNode;
  }

  public applyEdgeUpdates(updates: EdgeCostUpdate[]): void {
    const affected = new Set<number>();
    for (const upd of updates) {
      if (upd.edgeId < 0 || upd.edgeId >= this.graph.edgeCount) continue;
      const clamped = Number.isFinite(upd.newCost) && upd.newCost >= 0 ? upd.newCost : Infinity;
      if (this.edgeCosts[upd.edgeId] === clamped) continue;
      this.edgeCosts[upd.edgeId] = clamped;
      affected.add(this.graph.edgeFrom[upd.edgeId]);
      if (this.profile === 'walking') {
        affected.add(this.graph.edgeTo[upd.edgeId]);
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
      const [startK1, startK2] = this.calculateKey(this.startNode);
      if (
        compareKeys(topKey.k1, topKey.k2, startK1, startK2) >= 0 &&
        valuesEqual(this.rhs[this.startNode], this.g[this.startNode])
      ) {
        break;
      }

      const popped = this.heap.pop()!;
      const u = popped.node;
      const [kNew1, kNew2] = this.calculateKey(u);

      if (compareKeys(popped.k1, popped.k2, kNew1, kNew2) < 0) {
        this.heap.insertOrUpdate(u, kNew1, kNew2);
        continue;
      }

      expandedNodes++;

      if (this.g[u] > this.rhs[u]) {
        this.g[u] = this.rhs[u];
        this.forEachPredecessor(u, (p, eid) => {
          collector.record(eid, p, u, 1);
          if (exploredEdges[eid] === 0) {
            exploredEdges[eid] = 1;
            exploredEdgeCount++;
          }
          this.updateVertex(p);
        });
      } else {
        this.g[u] = Infinity;
        this.updateVertex(u);
        this.forEachPredecessor(u, (p, eid) => {
          collector.record(eid, p, u, 1);
          if (exploredEdges[eid] === 0) {
            exploredEdges[eid] = 1;
            exploredEdgeCount++;
          }
          this.updateVertex(p);
        });
      }
    }

    const found = Number.isFinite(this.g[this.startNode]);
    let pathNodes = new Int32Array(0);
    let pathEdges = new Int32Array(0);
    let distanceMeters = 0;
    let travelTimeSeconds = 0;

    if (found) {
      const nodes: number[] = [this.startNode];
      const edges: number[] = [];
      const seen = new Uint8Array(this.graph.nodeCount);
      let curr = this.startNode;

      while (curr !== this.goalNode && !seen[curr]) {
        seen[curr] = 1;
        let bestSucc = -1;
        let bestEdge = -1;
        let bestVal = Infinity;

        this.forEachSuccessor(curr, (succ, eid) => {
          const val = this.edgeCosts[eid] + this.g[succ];
          if (val < bestVal) {
            bestVal = val;
            bestSucc = succ;
            bestEdge = eid;
          }
        });

        if (bestSucc === -1 || bestEdge === -1) break;
        edges.push(bestEdge);
        nodes.push(bestSucc);
        const len = this.graph.edgeLengths[bestEdge];
        const spd =
          this.graph.edgeHighwayCodes &&
          this.graph.edgeHighwayCodes.length === this.graph.edgeCount
            ? getEdgeSpeedForProfile(this.graph, bestEdge, this.profile)
            : this.graph.edgeSpeeds[bestEdge];
        distanceMeters += len;
        travelTimeSeconds += len / Math.max(0.1, spd);
        curr = bestSucc;
      }

      if (curr === this.goalNode) {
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

export function runGraphDStarLite(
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

  const solver = new GraphDStarLiteSolver(graph, startNode, endNode, mode, profile);
  return solver.computeShortestPath(recordingLevel).run;
}
