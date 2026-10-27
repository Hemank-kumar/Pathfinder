import { RoadGraph } from '@/lib/data/buildGraph';
import { runGraphAStar } from './graphAStar';
import { runGraphBFS } from './graphBFS';
import { runGraphDFS } from './graphDFS';
import { runGraphDijkstra } from './graphDijkstra';
import { runGraphGreedy } from './graphGreedy';
import { GraphCostMode, GraphRun } from './types';

export * from './types';
export { runGraphAStar } from './graphAStar';
export { runGraphBFS } from './graphBFS';
export { runGraphDFS } from './graphDFS';
export { runGraphDijkstra } from './graphDijkstra';
export { runGraphGreedy } from './graphGreedy';

export type GraphAlgorithmId = 'dijkstra' | 'astar' | 'bfs' | 'dfs' | 'greedy';

export function runGraphAlgorithm(
  algorithm: GraphAlgorithmId,
  graph: RoadGraph,
  startNode: number,
  endNode: number,
  mode: GraphCostMode = 'shortest'
): GraphRun {
  switch (algorithm) {
    case 'dijkstra':
      return runGraphDijkstra(graph, startNode, endNode, mode);
    case 'astar':
      return runGraphAStar(graph, startNode, endNode, mode);
    case 'greedy':
      return runGraphGreedy(graph, startNode, endNode, mode);
    case 'bfs':
      return runGraphBFS(graph, startNode, endNode, mode);
    case 'dfs':
      return runGraphDFS(graph, startNode, endNode, mode);
    default:
      return runGraphAStar(graph, startNode, endNode, mode);
  }
}
