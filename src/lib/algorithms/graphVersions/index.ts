import { ExplorationDirection, RecordingLevel, TravelProfile } from '@/domain/types';
import { RoadGraph } from '@/lib/data/buildGraph';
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
import { runGraphYensKShortest } from './graphYensKShortest';
import { runGraphFullSweep } from './graphFullSweep';
import { runGraphLPAStar } from '@/lib/algorithms/incremental/lpaStar';
import { runGraphDStarLite } from '@/lib/algorithms/incremental/dStarLite';
import { GraphCostMode, GraphRun } from './types';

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
export { runGraphYensKShortest } from './graphYensKShortest';
export { runGraphFullSweep } from './graphFullSweep';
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

export function runGraphAlgorithm(
  algorithm: GraphAlgorithmId,
  graph: RoadGraph,
  startNode: number,
  endNode: number,
  mode: GraphCostMode = 'shortest',
  profile: TravelProfile = 'driving',
  recordingLevel: RecordingLevel = 'full',
  explorationDirection: ExplorationDirection = 'forward'
): GraphRun {
  if (explorationDirection === 'bidirectional') {
    switch (algorithm) {
      case 'astar':
      case 'bidirectional_astar':
        return runGraphBidirectionalAStar(graph, startNode, endNode, mode, profile, recordingLevel);
      case 'dijkstra':
      case 'bidirectional_dijkstra':
        return runGraphBidirectionalDijkstra(graph, startNode, endNode, mode, profile, recordingLevel);
      case 'bfs':
      case 'bidirectional_bfs':
        return runGraphBidirectionalBFS(graph, startNode, endNode, mode, profile, recordingLevel);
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
        const res = runGraphYensKShortest(graph, startNode, endNode, mode, profile, recordingLevel, 3);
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
      return runGraphDijkstra(graph, startNode, endNode, mode, profile, recordingLevel);
    case 'astar':
      return runGraphAStar(graph, startNode, endNode, mode, profile, recordingLevel);
    case 'weighted_astar':
      return runGraphWeightedAStar(graph, startNode, endNode, mode, profile, recordingLevel, 1.5);
    case 'bidirectional_astar':
      return runGraphBidirectionalAStar(graph, startNode, endNode, mode, profile, recordingLevel);
    case 'bidirectional_dijkstra':
      return runGraphBidirectionalDijkstra(graph, startNode, endNode, mode, profile, recordingLevel);
    case 'bidirectional_bfs':
      return runGraphBidirectionalBFS(graph, startNode, endNode, mode, profile, recordingLevel);
    case 'yens_k_shortest':
      return runGraphYensKShortest(graph, startNode, endNode, mode, profile, recordingLevel, 3);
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
      return runGraphAStar(graph, startNode, endNode, mode, profile, recordingLevel);
  }
}
