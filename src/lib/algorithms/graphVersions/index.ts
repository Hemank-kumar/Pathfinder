import { ExplorationDirection, RecordingLevel, TravelProfile } from '@/domain/types';
import { RoadGraph } from '@/lib/data/buildGraph';
import { countReachableNetwork } from './graphShared';
import { runGraphAStar } from './graphAStar';
import { runGraphBFS } from './graphBFS';
import { runGraphBidirectionalAStar } from './graphBidirectionalAStar';
import { runGraphBidirectionalBFS } from './graphBidirectionalBFS';
import { runGraphBidirectionalDijkstra } from './graphBidirectionalDijkstra';
import { runGraphDFS } from './graphDFS';
import { runGraphDijkstra } from './graphDijkstra';
import { runGraphGreedy } from './graphGreedy';
import { runGraphReverseSearch } from './graphReverse';
import { runGraphWeightedAStar } from './graphWeightedAStar';
import { computeRoadAlternativeList, runGraphYensKShortest } from './graphYensKShortest';
import { runGraphFullNetworkExploration, runGraphFullSweep } from './graphFullSweep';
import { runGraphLPAStar } from '@/lib/algorithms/incremental/lpaStar';
import { runGraphDStarLite } from '@/lib/algorithms/incremental/dStarLite';
import { GraphCostMode, GraphRun, GraphSearchOptions } from './types';

export * from './types';
export { runGraphAStar } from './graphAStar';
export { runGraphBFS } from './graphBFS';
export { runGraphBidirectionalAStar } from './graphBidirectionalAStar';
export { runGraphBidirectionalBFS } from './graphBidirectionalBFS';
export { runGraphBidirectionalDijkstra } from './graphBidirectionalDijkstra';
export { runGraphDFS } from './graphDFS';
export { runGraphDijkstra } from './graphDijkstra';
export { runGraphGreedy } from './graphGreedy';
export { runGraphWeightedAStar } from './graphWeightedAStar';
export { computeRoadAlternativeList, runGraphYensKShortest } from './graphYensKShortest';
export { runGraphFullNetworkExploration, runGraphFullSweep } from './graphFullSweep';
export { countReachableNetwork, verifyLegalGraphPath } from './graphShared';
export { runGraphLPAStar, GraphLPAStarSolver } from '@/lib/algorithms/incremental/lpaStar';
export { runGraphDStarLite, GraphDStarLiteSolver } from '@/lib/algorithms/incremental/dStarLite';

export type GraphAlgorithmId =
  | 'dijkstra'
  | 'astar'
  | 'bfs'
  | 'dfs'
  | 'greedy'
  | 'bidirectional_astar'
  | 'bidirectional_bfs'
  | 'bidirectional_dijkstra'
  | 'weighted_astar'
  | 'yens_k_shortest'
  | 'lpa_star'
  | 'd_star_lite'
  | 'full_bfs'
  | 'full_dfs';

function dispatchGraphAlgorithmCore(
  algorithm: GraphAlgorithmId,
  graph: RoadGraph,
  startNode: number,
  endNode: number,
  mode: GraphCostMode,
  profile: TravelProfile,
  recordingLevel: RecordingLevel,
  explorationDirection: ExplorationDirection,
  options?: GraphSearchOptions
): GraphRun {
  const explorationMode = options?.explorationMode ?? 'efficient';

  // MODE C — Full Network Exploration (with optional destination route preservation)
  if (
    explorationMode === 'full_network' &&
    algorithm !== 'full_bfs' &&
    algorithm !== 'full_dfs'
  ) {
    return runGraphFullNetworkExploration(
      graph,
      algorithm,
      startNode,
      endNode,
      mode,
      profile,
      recordingLevel,
      explorationDirection
    );
  }

  if (explorationDirection === 'bidirectional') {
    switch (algorithm) {
      case 'astar':
      case 'bidirectional_astar':
        return runGraphBidirectionalAStar(
          graph,
          startNode,
          endNode,
          mode,
          profile,
          recordingLevel,
          options
        );
      case 'dijkstra':
      case 'bidirectional_dijkstra':
        return runGraphBidirectionalDijkstra(
          graph,
          startNode,
          endNode,
          mode,
          profile,
          recordingLevel,
          options
        );
      case 'bfs':
      case 'bidirectional_bfs':
        return runGraphBidirectionalBFS(
          graph,
          startNode,
          endNode,
          mode,
          profile,
          recordingLevel,
          options
        );
      default:
        break;
    }
  }

  if (explorationDirection === 'reverse') {
    switch (algorithm) {
      case 'dijkstra':
      case 'astar':
      case 'weighted_astar':
      case 'bfs':
      case 'dfs':
      case 'greedy':
        return runGraphReverseSearch(algorithm, graph, startNode, endNode, mode, profile, recordingLevel);
      case 'd_star_lite': {
        const res = runGraphDStarLite(graph, startNode, endNode, mode, profile, recordingLevel);
        return {
          ...res,
          directions: new Uint8Array(res.edgeIds.length).fill(1),
          explorationDirection: 'reverse',
        };
      }
      case 'lpa_star': {
        const res = runGraphLPAStar(graph, startNode, endNode, mode, profile, recordingLevel);
        return {
          ...res,
          directions: new Uint8Array(res.edgeIds.length).fill(1),
          explorationDirection: 'reverse',
        };
      }
      case 'yens_k_shortest': {
        const res = runGraphYensKShortest(
          graph,
          startNode,
          endNode,
          mode,
          profile,
          recordingLevel,
          options?.alternativeCount ?? 3,
          options?.diversityFilter ?? false
        );
        return {
          ...res,
          directions: new Uint8Array(res.edgeIds.length).fill(1),
          explorationDirection: 'reverse',
        };
      }
      default:
        break;
    }
  }

  switch (algorithm) {
    case 'dijkstra':
      return runGraphDijkstra(graph, startNode, endNode, mode, profile, recordingLevel, options);
    case 'astar':
      return runGraphAStar(graph, startNode, endNode, mode, profile, recordingLevel, options);
    case 'weighted_astar':
      return runGraphWeightedAStar(graph, startNode, endNode, mode, profile, recordingLevel, 1.5);
    case 'bidirectional_astar':
      return runGraphBidirectionalAStar(graph, startNode, endNode, mode, profile, recordingLevel, options);
    case 'bidirectional_dijkstra':
      return runGraphBidirectionalDijkstra(graph, startNode, endNode, mode, profile, recordingLevel, options);
    case 'bidirectional_bfs':
      return runGraphBidirectionalBFS(graph, startNode, endNode, mode, profile, recordingLevel, options);
    case 'yens_k_shortest':
      return runGraphYensKShortest(
        graph,
        startNode,
        endNode,
        mode,
        profile,
        recordingLevel,
        options?.alternativeCount ?? 3,
        options?.diversityFilter ?? false
      );
    case 'lpa_star':
      return runGraphLPAStar(graph, startNode, endNode, mode, profile, recordingLevel);
    case 'd_star_lite':
      return runGraphDStarLite(graph, startNode, endNode, mode, profile, recordingLevel);
    case 'greedy':
      return runGraphGreedy(graph, startNode, endNode, mode, profile, recordingLevel);
    case 'bfs':
      return runGraphBFS(graph, startNode, endNode, mode, profile, recordingLevel);
    case 'dfs':
      return runGraphDFS(graph, startNode, endNode, mode, profile, recordingLevel);
    case 'full_bfs':
      return runGraphFullSweep(graph, startNode, 'full_bfs', mode, profile, recordingLevel);
    case 'full_dfs':
      return runGraphFullSweep(graph, startNode, 'full_dfs', mode, profile, recordingLevel);
    default:
      return runGraphAStar(graph, startNode, endNode, mode, profile, recordingLevel, options);
  }
}

export function runGraphAlgorithm(
  algorithm: GraphAlgorithmId,
  graph: RoadGraph,
  startNode: number,
  endNode: number,
  mode: GraphCostMode = 'shortest',
  profile: TravelProfile = 'driving',
  recordingLevel: RecordingLevel = 'full',
  explorationDirection: ExplorationDirection = 'forward',
  options?: GraphSearchOptions
): GraphRun {
  const result = dispatchGraphAlgorithmCore(
    algorithm,
    graph,
    startNode,
    endNode,
    mode,
    profile,
    recordingLevel,
    explorationDirection,
    options
  );

  result.algorithmId = algorithm;
  if (!result.explorationMode) {
    result.explorationMode = options?.explorationMode ?? 'efficient';
  }

  // Populate network coverage & optional alternative routes only when visualization stats/alternatives are needed
  if (recordingLevel !== 'none' && graph && graph.nodeCount > 0) {
    if (result.reachableEdgeCount === undefined || result.reachableNodeCount === undefined) {
      const reach = countReachableNetwork(
        graph,
        result.explorationDirection === 'reverse' && endNode >= 0 ? endNode : startNode,
        profile,
        endNode,
        result.explorationDirection === 'bidirectional'
      );
      result.reachableNodeCount = reach.reachableNodeCount;
      result.reachableEdgeCount = reach.reachableEdgeCount;
      result.networkCoveragePercent =
        reach.reachableEdgeCount > 0
          ? Math.min(100, Math.round((result.exploredEdgeCount / reach.reachableEdgeCount) * 100))
          : 100;
    }

    const wantAlts = (options?.alternativeCount ?? 1) > 1;
    if (
      wantAlts &&
      result.found &&
      startNode !== endNode &&
      algorithm !== 'full_bfs' &&
      algorithm !== 'full_dfs' &&
      algorithm !== 'yens_k_shortest'
    ) {
      const altRes = computeRoadAlternativeList(
        graph,
        startNode,
        endNode,
        mode,
        profile,
        options?.alternativeCount ?? 3,
        options?.diversityFilter ?? false
      );
      result.alternativePaths = altRes.alternatives;
      result.alternativesRuntimeMs = altRes.runtimeMs;
      result.alternativesMode = altRes.mode;
    }
  }

  return result;
}
