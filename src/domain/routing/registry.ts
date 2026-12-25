export type UnifiedAlgorithmId =
  | 'astar'
  | 'dijkstra'
  | 'bfs'
  | 'dfs'
  | 'greedy'
  | 'bidirectional_astar'
  | 'bidirectional_bfs'
  | 'bidirectional_dijkstra'
  | 'weighted_astar'
  | 'yens_k_shortest'
  | 'jps'
  | 'lpa_star'
  | 'd_star_lite'
  | 'full_bfs'
  | 'full_dfs';

export type GraphRepresentation = 'grid' | 'road_graph';
export type CostModel =
  | 'unweighted'
  | 'weighted_terrain'
  | 'shortest_distance'
  | 'fastest_time';

export type OptimalityGuarantee =
  | 'optimal'
  | 'optimal_unweighted_4dir'
  | 'bounded_suboptimal'
  | 'non_optimal';

export interface AlgorithmCapability {
  id: UnifiedAlgorithmId;
  name: string;
  shortName: string;
  category:
    | 'heuristic'
    | 'uniform_cost'
    | 'unweighted'
    | 'bidirectional'
    | 'incremental'
    | 'k_shortest';
  implemented: boolean;
  supportedGraphTypes: GraphRepresentation[];
  supportedCostModels: CostModel[];
  heuristicRequirement: 'none' | 'admissible' | 'greedy';
  optimalityGuarantee: OptimalityGuarantee;
  supportsWeights: boolean;
  supportsTurnRestrictions: boolean;
  supportsVisualizationEvents: boolean;
  supportsCancellation: boolean;
  complexity: {
    time: string;
    space: string;
  };
  limitations: string;
  recommendedUseCases: string;
}

export const ALGORITHM_REGISTRY: Record<UnifiedAlgorithmId, AlgorithmCapability> = {
  astar: {
    id: 'astar',
    name: 'A* Search',
    shortName: 'A*',
    category: 'heuristic',
    implemented: true,
    supportedGraphTypes: ['grid', 'road_graph'],
    supportedCostModels: ['unweighted', 'weighted_terrain', 'shortest_distance', 'fastest_time'],
    heuristicRequirement: 'admissible',
    optimalityGuarantee: 'optimal',
    supportsWeights: true,
    supportsTurnRestrictions: true,
    supportsVisualizationEvents: true,
    supportsCancellation: false,
    complexity: { time: 'O((V + E) log V)', space: 'O(V)' },
    limitations: 'Requires an admissible heuristic; speed-based road heuristics weaken when graph maxSpeed far exceeds local road speeds.',
    recommendedUseCases: 'Default single-pair shortest distance or fastest travel time routing.',
  },
  dijkstra: {
    id: 'dijkstra',
    name: "Dijkstra's Algorithm",
    shortName: 'Dijkstra',
    category: 'uniform_cost',
    implemented: true,
    supportedGraphTypes: ['grid', 'road_graph'],
    supportedCostModels: ['unweighted', 'weighted_terrain', 'shortest_distance', 'fastest_time'],
    heuristicRequirement: 'none',
    optimalityGuarantee: 'optimal',
    supportsWeights: true,
    supportsTurnRestrictions: true,
    supportsVisualizationEvents: true,
    supportsCancellation: false,
    complexity: { time: 'O((V + E) log V)', space: 'O(V)' },
    limitations: 'Expands omnidirectionally without heuristic guidance; explores more nodes than A*. Rejects negative weights.',
    recommendedUseCases: 'Optimality oracle, multi-target/isochrone expansion, and baseline comparison.',
  },
  bfs: {
    id: 'bfs',
    name: 'Breadth-First Search (BFS)',
    shortName: 'BFS',
    category: 'unweighted',
    implemented: true,
    supportedGraphTypes: ['grid', 'road_graph'],
    supportedCostModels: ['unweighted'],
    heuristicRequirement: 'none',
    optimalityGuarantee: 'optimal_unweighted_4dir',
    supportsWeights: false,
    supportsTurnRestrictions: false,
    supportsVisualizationEvents: true,
    supportsCancellation: false,
    complexity: { time: 'O(V + E)', space: 'O(V)' },
    limitations: 'Minimizes edge/hop count only. Not optimal on weighted terrain, road distances/times, or 8-dir diagonal grids.',
    recommendedUseCases: 'Unweighted hop-distance exploration and connected-component traversal.',
  },
  dfs: {
    id: 'dfs',
    name: 'Depth-First Search (DFS)',
    shortName: 'DFS',
    category: 'unweighted',
    implemented: true,
    supportedGraphTypes: ['grid', 'road_graph'],
    supportedCostModels: ['unweighted'],
    heuristicRequirement: 'none',
    optimalityGuarantee: 'non_optimal',
    supportsWeights: false,
    supportsTurnRestrictions: false,
    supportsVisualizationEvents: true,
    supportsCancellation: false,
    complexity: { time: 'O(V + E)', space: 'O(V)' },
    limitations: 'Does not find shortest paths; paths depend heavily on neighbor ordering.',
    recommendedUseCases: 'Educational demonstration of non-optimal deep exploration.',
  },
  greedy: {
    id: 'greedy',
    name: 'Greedy Best-First Search',
    shortName: 'Greedy',
    category: 'heuristic',
    implemented: true,
    supportedGraphTypes: ['grid', 'road_graph'],
    supportedCostModels: ['unweighted', 'shortest_distance'],
    heuristicRequirement: 'greedy',
    optimalityGuarantee: 'non_optimal',
    supportsWeights: false,
    supportsTurnRestrictions: false,
    supportsVisualizationEvents: true,
    supportsCancellation: false,
    complexity: { time: 'O((V + E) log V)', space: 'O(V)' },
    limitations: 'Ignores accumulated path cost g; can produce suboptimal detours around obstacles or cul-de-sacs.',
    recommendedUseCases: 'Demonstrating heuristic guidance vs optimality trade-off.',
  },
  bidirectional_astar: {
    id: 'bidirectional_astar',
    name: 'Bidirectional A*',
    shortName: 'Bi-A*',
    category: 'bidirectional',
    implemented: true,
    supportedGraphTypes: ['grid', 'road_graph'],
    supportedCostModels: ['unweighted', 'weighted_terrain', 'shortest_distance', 'fastest_time'],
    heuristicRequirement: 'admissible',
    optimalityGuarantee: 'optimal',
    supportsWeights: true,
    supportsTurnRestrictions: false,
    supportsVisualizationEvents: true,
    supportsCancellation: false,
    complexity: { time: 'O((V + E) log V)', space: 'O(V)' },
    limitations: 'Simultaneous forward and backward waves using admissible heuristics and reverse CSR.',
    recommendedUseCases: 'Visual dual-origin shortest-path routing meeting in the middle.',
  },
  bidirectional_bfs: {
    id: 'bidirectional_bfs',
    name: 'Bidirectional BFS',
    shortName: 'Bi-BFS',
    category: 'bidirectional',
    implemented: true,
    supportedGraphTypes: ['grid', 'road_graph'],
    supportedCostModels: ['unweighted'],
    heuristicRequirement: 'none',
    optimalityGuarantee: 'optimal_unweighted_4dir',
    supportsWeights: false,
    supportsTurnRestrictions: false,
    supportsVisualizationEvents: true,
    supportsCancellation: false,
    complexity: { time: 'O(b^(d/2))', space: 'O(b^(d/2))' },
    limitations: 'Unweighted hop-count only; requires reverse adjacency on directed graphs.',
    recommendedUseCases: 'Fast unweighted hop-count search on large graphs.',
  },
  bidirectional_dijkstra: {
    id: 'bidirectional_dijkstra',
    name: 'Bidirectional Dijkstra',
    shortName: 'Bi-Dijkstra',
    category: 'bidirectional',
    implemented: true,
    supportedGraphTypes: ['grid', 'road_graph'],
    supportedCostModels: ['unweighted', 'weighted_terrain', 'shortest_distance', 'fastest_time'],
    heuristicRequirement: 'none',
    optimalityGuarantee: 'optimal',
    supportsWeights: true,
    supportsTurnRestrictions: false,
    supportsVisualizationEvents: true,
    supportsCancellation: false,
    complexity: { time: 'O((V + E) log V)', space: 'O(V)' },
    limitations: 'Requires reverse CSR adjacency for directed road graphs and proper stopping condition.',
    recommendedUseCases: 'Optimal point-to-point search without heuristics.',
  },
  weighted_astar: {
    id: 'weighted_astar',
    name: 'Weighted A*',
    shortName: 'Weighted A*',
    category: 'heuristic',
    implemented: true,
    supportedGraphTypes: ['grid', 'road_graph'],
    supportedCostModels: ['unweighted', 'weighted_terrain', 'shortest_distance', 'fastest_time'],
    heuristicRequirement: 'admissible',
    optimalityGuarantee: 'bounded_suboptimal',
    supportsWeights: true,
    supportsTurnRestrictions: true,
    supportsVisualizationEvents: true,
    supportsCancellation: false,
    complexity: { time: 'O((V + E) log V)', space: 'O(V)' },
    limitations: 'Solution cost is bounded by w * optimalCost for w >= 1; not strictly optimal when w > 1.',
    recommendedUseCases: 'Trading bounded suboptimality for faster search.',
  },
  yens_k_shortest: {
    id: 'yens_k_shortest',
    name: "Yen's K-Shortest Loopless Paths",
    shortName: 'Yen K-SP',
    category: 'k_shortest',
    implemented: true,
    supportedGraphTypes: ['road_graph'],
    supportedCostModels: ['shortest_distance', 'fastest_time'],
    heuristicRequirement: 'none',
    optimalityGuarantee: 'optimal',
    supportsWeights: true,
    supportsTurnRestrictions: false,
    supportsVisualizationEvents: true,
    supportsCancellation: false,
    complexity: { time: 'O(K * V * (E + V log V))', space: 'O(K * V)' },
    limitations: 'Expensive for large K or huge networks; strictly for loopless alternative routes.',
    recommendedUseCases: 'Generating top-K alternative road routes.',
  },
  jps: {
    id: 'jps',
    name: 'Jump Point Search',
    shortName: 'JPS',
    category: 'heuristic',
    implemented: true,
    supportedGraphTypes: ['grid'],
    supportedCostModels: ['unweighted'],
    heuristicRequirement: 'admissible',
    optimalityGuarantee: 'optimal',
    supportsWeights: false,
    supportsTurnRestrictions: false,
    supportsVisualizationEvents: true,
    supportsCancellation: false,
    complexity: { time: 'O((V + E) log V) pruned', space: 'O(V)' },
    limitations: 'Only valid on uniform-cost 8-directional grids (no terrain weights, no road graphs).',
    recommendedUseCases: 'High-speed optimal search on large uniform 8-directional grids.',
  },
  lpa_star: {
    id: 'lpa_star',
    name: 'Lifelong Planning A*',
    shortName: 'LPA*',
    category: 'incremental',
    implemented: true,
    supportedGraphTypes: ['road_graph'],
    supportedCostModels: ['shortest_distance', 'fastest_time'],
    heuristicRequirement: 'admissible',
    optimalityGuarantee: 'optimal',
    supportsWeights: true,
    supportsTurnRestrictions: false,
    supportsVisualizationEvents: true,
    supportsCancellation: false,
    complexity: { time: 'Incremental repair', space: 'O(V)' },
    limitations: 'Assumes fixed start and goal; handles dynamic edge cost changes.',
    recommendedUseCases: 'Dynamic traffic/closure replanning comparisons.',
  },
  d_star_lite: {
    id: 'd_star_lite',
    name: 'D* Lite',
    shortName: 'D* Lite',
    category: 'incremental',
    implemented: true,
    supportedGraphTypes: ['road_graph'],
    supportedCostModels: ['shortest_distance', 'fastest_time'],
    heuristicRequirement: 'admissible',
    optimalityGuarantee: 'optimal',
    supportsWeights: true,
    supportsTurnRestrictions: false,
    supportsVisualizationEvents: true,
    supportsCancellation: false,
    complexity: { time: 'Incremental repair', space: 'O(V)' },
    limitations: 'Searches backward from goal; higher memory/key maintenance overhead.',
    recommendedUseCases: 'Dynamic replanning with moving agent or live obstacle updates.',
  },
  full_bfs: {
    id: 'full_bfs',
    name: 'Full Network Sweep (BFS Wavefront)',
    shortName: 'Sweep BFS',
    category: 'unweighted',
    implemented: true,
    supportedGraphTypes: ['road_graph'],
    supportedCostModels: ['unweighted'],
    heuristicRequirement: 'none',
    optimalityGuarantee: 'non_optimal',
    supportsWeights: false,
    supportsTurnRestrictions: false,
    supportsVisualizationEvents: true,
    supportsCancellation: false,
    complexity: { time: 'O(V + E)', space: 'O(V)' },
    limitations: 'Traverses entire connected component without target path reconstruction.',
    recommendedUseCases: 'Exploring every street radiating from a starting location.',
  },
  full_dfs: {
    id: 'full_dfs',
    name: 'Full Network Sweep (DFS Street Snake)',
    shortName: 'Sweep DFS',
    category: 'unweighted',
    implemented: true,
    supportedGraphTypes: ['road_graph'],
    supportedCostModels: ['unweighted'],
    heuristicRequirement: 'none',
    optimalityGuarantee: 'non_optimal',
    supportsWeights: false,
    supportsTurnRestrictions: false,
    supportsVisualizationEvents: true,
    supportsCancellation: false,
    complexity: { time: 'O(V + E)', space: 'O(V)' },
    limitations: 'Traverses entire connected component deeply without target path reconstruction.',
    recommendedUseCases: 'Demonstrating deep winding exploration across every reachable street.',
  },
};

export function getAlgorithmCapability(id: UnifiedAlgorithmId): AlgorithmCapability {
  return ALGORITHM_REGISTRY[id];
}

export function listImplementedAlgorithms(
  graphType?: GraphRepresentation
): AlgorithmCapability[] {
  return Object.values(ALGORITHM_REGISTRY).filter(
    (entry) =>
      entry.implemented &&
      (!graphType || entry.supportedGraphTypes.includes(graphType))
  );
}

export function isAlgorithmOptimalFor(
  id: UnifiedAlgorithmId,
  costModel: CostModel,
  allowDiagonal: boolean = false
): boolean {
  const cap = ALGORITHM_REGISTRY[id];
  if (!cap) return false;
  if (cap.optimalityGuarantee === 'optimal') return true;
  if (cap.optimalityGuarantee === 'optimal_unweighted_4dir') {
    return costModel === 'unweighted' && !allowDiagonal;
  }
  return false;
}

/**
 * Returns true only when the algorithm strictly guarantees shortest-distance or
 * fastest-travel-time optimality on a weighted road graph.
 */
export function guaranteesRoadCostOptimality(id: UnifiedAlgorithmId): boolean {
  const cap = ALGORITHM_REGISTRY[id];
  return Boolean(cap && cap.supportsWeights && cap.optimalityGuarantee === 'optimal');
}
