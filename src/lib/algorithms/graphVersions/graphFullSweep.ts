import { RecordingLevel, TravelProfile } from '@/domain/types';
import { RoadGraph } from '@/lib/data/buildGraph';
import { EventCollector, GraphCostMode, GraphRun } from './types';
import {
  createEmptyGraphRun,
  getNeighborEdgesForProfile,
  nowMs,
} from './graphShared';

/**
 * Full-Component Network Sweep ('full_bfs' | 'full_dfs').
 *
 * Contract:
 * - Goal: traverse the entire reachable connected component from `startNode`
 *   respecting `travelProfile` access restrictions and contraflow rules.
 * - Records every reachable edge once into `run.edgeIds` (including closing loop/cross edges).
 * - `run.found`: `true` if any edges were explored, `false` otherwise.
 * - `run.pathNodes`: empty `Int32Array(0)`.
 * - `run.pathEdges`: empty `Int32Array(0)`.
 * - `run.distanceMeters`: `0`, `run.travelTimeSeconds`: `0`.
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
        // Compact recording keeps kind === 0 events; full recording keeps discovery kind === 0 as well for sweeps
        collector.record(edgeId, u, v, 0, 1.0);
      }

      if (!visited[v] && !queuedOrStacked[v]) {
        queuedOrStacked[v] = 1;
        frontier.push(v);
      }
    });
  }

  const finished = collector.finish();
  return {
    ...finished,
    pathNodes: new Int32Array(0),
    pathEdges: new Int32Array(0),
    found: exploredEdgeCount > 0,
    visitedNodeCount,
    exploredEdgeCount,
    distanceMeters: 0,
    travelTimeSeconds: 0,
    runtimeMs: nowMs() - startTime,
    mode,
    profile,
  };
}
