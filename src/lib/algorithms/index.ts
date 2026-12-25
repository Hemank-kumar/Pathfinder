import { Algorithm, AlgorithmId, AlgorithmOptions, AlgorithmResult, GridData, Point } from './types';
import { dijkstra } from './dijkstra';
import { astar } from './astar';
import { bfs } from './bfs';
import { dfs } from './dfs';
import { greedy } from './greedy';
import { bidirectionalAStar } from './bidirectionalAStar';
import { bidirectionalBfs } from './bidirectionalBfs';
import { bidirectionalDijkstra } from './bidirectionalDijkstra';
import { weightedAStar } from './weightedAStar';
import { jps } from './jps';

export * from './types';
export { dijkstra } from './dijkstra';
export { astar } from './astar';
export { bfs } from './bfs';
export { dfs } from './dfs';
export { greedy } from './greedy';
export { bidirectionalAStar } from './bidirectionalAStar';
export { bidirectionalBfs } from './bidirectionalBfs';
export { bidirectionalDijkstra } from './bidirectionalDijkstra';
export { weightedAStar } from './weightedAStar';
export { jps } from './jps';

export interface AlgorithmMetadata {
  id: AlgorithmId;
  name: string;
  category: 'Heuristic' | 'Uniform Cost' | 'Unweighted' | 'Bidirectional';
  optimal: boolean;
  supportsWeights: boolean;
  priorityDescription: string;
  notes: string;
}

export const ALGORITHM_METADATA: Record<AlgorithmId, AlgorithmMetadata> = {
  astar: {
    id: 'astar',
    name: 'A* Search',
    category: 'Heuristic',
    optimal: true,
    supportsWeights: true,
    priorityDescription: 'Min-heap by (f, h, id)',
    notes: 'Directed toward the goal using an admissible heuristic. Optimal for 4-dir (Manhattan/Euclidean) and 8-dir (Octile/Euclidean) weighted or unweighted graphs.',
  },
  dijkstra: {
    id: 'dijkstra',
    name: "Dijkstra's Algorithm",
    category: 'Uniform Cost',
    optimal: true,
    supportsWeights: true,
    priorityDescription: 'Min-heap by (g, id)',
    notes: 'Explores equally in all directions based on accumulated non-negative path cost. Guaranteed optimal.',
  },
  bfs: {
    id: 'bfs',
    name: 'Breadth-First Search (BFS)',
    category: 'Unweighted',
    optimal: false,
    supportsWeights: false,
    priorityDescription: 'FIFO queue (min hops)',
    notes: 'Minimizes edge/hop count only. Optimal on uniform-cost 4-dir unweighted grids; not shortest-path on weighted graphs or 8-dir diagonal grids.',
  },
  dfs: {
    id: 'dfs',
    name: 'Depth-First Search (DFS)',
    category: 'Unweighted',
    optimal: false,
    supportsWeights: false,
    priorityDescription: 'LIFO stack',
    notes: 'Plunges deep along one path. Demonstration only; does not find the shortest path.',
  },
  greedy: {
    id: 'greedy',
    name: 'Greedy Best-First',
    category: 'Heuristic',
    optimal: false,
    supportsWeights: false,
    priorityDescription: 'Min-heap by (h, id)',
    notes: 'Fast heuristic expansion toward target. Ignores accumulated cost g and is not optimal.',
  },
  bidirectional_astar: {
    id: 'bidirectional_astar',
    name: 'Bidirectional A*',
    category: 'Bidirectional',
    optimal: true,
    supportsWeights: true,
    priorityDescription: 'Dual min-heaps by (g + h, h, id)',
    notes: 'Searches simultaneously from both start and target using admissible heuristics. Guaranteed optimal.',
  },
  bidirectional_bfs: {
    id: 'bidirectional_bfs',
    name: 'Bidirectional BFS',
    category: 'Bidirectional',
    optimal: false,
    supportsWeights: false,
    priorityDescription: 'Dual FIFO queues (min hops)',
    notes: 'Searches simultaneously from start and target; minimizes hop count on unweighted graphs.',
  },
  bidirectional_dijkstra: {
    id: 'bidirectional_dijkstra',
    name: 'Bidirectional Dijkstra',
    category: 'Bidirectional',
    optimal: true,
    supportsWeights: true,
    priorityDescription: 'Dual min-heaps by (g, id)',
    notes: 'Dual-frontier uniform-cost search with proper termination condition. Guaranteed optimal.',
  },
  weighted_astar: {
    id: 'weighted_astar',
    name: 'Weighted A*',
    category: 'Heuristic',
    optimal: false,
    supportsWeights: true,
    priorityDescription: 'Min-heap by (g + w*h, h, id)',
    notes: 'Bounded suboptimal search guaranteeing path cost <= w * optimalCost (default w = 1.5).',
  },
  jps: {
    id: 'jps',
    name: 'Jump Point Search',
    category: 'Heuristic',
    optimal: true,
    supportsWeights: false,
    priorityDescription: 'Min-heap over pruned 8-dir jump points',
    notes: 'Prunes symmetric grid paths by jumping along straight/diagonal lines. Optimal on uniform 8-dir unweighted grids.',
  },
};

export const ALGORITHMS: Record<AlgorithmId, Algorithm> = {
  astar,
  dijkstra,
  bfs,
  dfs,
  greedy,
  bidirectional_astar: bidirectionalAStar,
  bidirectional_bfs: bidirectionalBfs,
  bidirectional_dijkstra: bidirectionalDijkstra,
  weighted_astar: weightedAStar,
  jps,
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
