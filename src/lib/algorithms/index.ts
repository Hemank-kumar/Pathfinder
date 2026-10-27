import { Algorithm, AlgorithmId, AlgorithmOptions, AlgorithmResult, GridData, Point } from './types';
import { dijkstra } from './dijkstra';
import { astar } from './astar';
import { bfs } from './bfs';
import { dfs } from './dfs';
import { greedy } from './greedy';

export * from './types';
export { dijkstra } from './dijkstra';
export { astar } from './astar';
export { bfs } from './bfs';
export { dfs } from './dfs';
export { greedy } from './greedy';

export interface AlgorithmMetadata {
  id: AlgorithmId;
  name: string;
  category: 'Heuristic' | 'Uniform Cost' | 'Unweighted';
  optimal: boolean;
  priorityDescription: string;
  notes: string;
}

export const ALGORITHM_METADATA: Record<AlgorithmId, AlgorithmMetadata> = {
  astar: {
    id: 'astar',
    name: 'A* Search',
    category: 'Heuristic',
    optimal: true,
    priorityDescription: 'Min-heap by g + h',
    notes: 'Directed toward the goal using an admissible heuristic. Guaranteed shortest path.',
  },
  dijkstra: {
    id: 'dijkstra',
    name: "Dijkstra's Algorithm",
    category: 'Uniform Cost',
    optimal: true,
    priorityDescription: 'Min-heap by g',
    notes: 'Explores equally in all directions based on accumulated path cost. Guaranteed optimal.',
  },
  bfs: {
    id: 'bfs',
    name: 'Breadth-First Search (BFS)',
    category: 'Unweighted',
    optimal: true,
    priorityDescription: 'FIFO queue',
    notes: 'Explores layer by layer. Optimal on unweighted networks.',
  },
  dfs: {
    id: 'dfs',
    name: 'Depth-First Search (DFS)',
    category: 'Unweighted',
    optimal: false,
    priorityDescription: 'LIFO stack',
    notes: 'Plunges deep along one path. Demonstration only; does not find the shortest path.',
  },
  greedy: {
    id: 'greedy',
    name: 'Greedy Best-First',
    category: 'Heuristic',
    optimal: false,
    priorityDescription: 'Min-heap by h',
    notes: 'Fast heuristic expansion toward target. Can be deceived by obstacles and is not optimal.',
  },
};

export const ALGORITHMS: Record<AlgorithmId, Algorithm> = {
  astar,
  dijkstra,
  bfs,
  dfs,
  greedy,
};

export function runAlgorithm(
  id: AlgorithmId,
  grid: GridData,
  start: Point,
  end: Point,
  options: AlgorithmOptions
): AlgorithmResult {
  const algo = ALGORITHMS[id];
  if (!algo) {
    throw new Error(`Unknown algorithm id: "${id}"`);
  }
  return algo(grid, start, end, options);
}
