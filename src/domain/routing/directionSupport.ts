import { ExplorationDirection } from '@/domain/types';

export interface DirectionSupportMatrixEntry {
  forward: boolean;
  reverse: boolean;
  bidirectional: boolean;
  reasons: Partial<Record<ExplorationDirection, string>>;
}

/**
 * Defines valid ExplorationDirection support per algorithm according to
 * correctness & optimality semantics on directed road graphs.
 */
export function getDirectionSupport(
  algorithmId: string,
  fullSweepMode: boolean = false
): DirectionSupportMatrixEntry {
  if (fullSweepMode || algorithmId === 'full_bfs' || algorithmId === 'full_dfs') {
    return {
      forward: true,
      reverse: false,
      bidirectional: false,
      reasons: {
        reverse: 'Full Network Sweep always radiates outward from the Start point.',
        bidirectional: 'Full Network Sweep traverses from a single Start origin across the component.',
      },
    };
  }

  switch (algorithmId) {
    case 'astar':
    case 'dijkstra':
    case 'bfs':
      return {
        forward: true,
        reverse: true,
        bidirectional: true,
        reasons: {},
      };

    case 'bidirectional_astar':
    case 'bidirectional_dijkstra':
    case 'bidirectional_bfs':
      return {
        forward: false,
        reverse: false,
        bidirectional: true,
        reasons: {
          forward: 'This explicit bidirectional variant always expands from both Start and End.',
          reverse: 'This explicit bidirectional variant always expands from both Start and End.',
        },
      };

    case 'weighted_astar':
      return {
        forward: true,
        reverse: true,
        bidirectional: false,
        reasons: {
          bidirectional:
            'Weighted A* (w > 1) breaks heuristic consistency across independent forward/reverse bounds.',
        },
      };

    case 'greedy':
      return {
        forward: true,
        reverse: true,
        bidirectional: false,
        reasons: {
          bidirectional: 'Greedy Best-First is ad hoc and does not guarantee valid bidirectional meeting.',
        },
      };

    case 'dfs':
      return {
        forward: true,
        reverse: true,
        bidirectional: false,
        reasons: {
          bidirectional: 'Depth-First Search is not meaningful bidirectionally.',
        },
      };

    case 'yens_k_shortest':
      return {
        forward: true,
        reverse: true,
        bidirectional: false,
        reasons: {
          bidirectional: "Yen's K-Shortest requires full path deviation trees and is single-direction.",
        },
      };

    case 'lpa_star':
    case 'd_star_lite':
      return {
        forward: true,
        reverse: true,
        bidirectional: false,
        reasons: {
          bidirectional: 'Incremental heuristic replanners operate in a single search direction.',
        },
      };

    case 'jps':
      return {
        forward: false,
        reverse: false,
        bidirectional: false,
        reasons: {
          forward: 'Jump Point Search applies only to uniform-cost 8-dir grids (/sandbox).',
          reverse: 'Jump Point Search applies only to uniform-cost 8-dir grids (/sandbox).',
          bidirectional: 'Jump Point Search applies only to uniform-cost 8-dir grids (/sandbox).',
        },
      };

    default:
      return {
        forward: true,
        reverse: false,
        bidirectional: false,
        reasons: {
          reverse: 'Reverse mode is not declared for this algorithm.',
          bidirectional: 'Bidirectional mode is not declared for this algorithm.',
        },
      };
  }
}

export function isDirectionSupported(
  algorithmId: string,
  direction: ExplorationDirection,
  fullSweepMode: boolean = false
): { supported: boolean; reason?: string } {
  const support = getDirectionSupport(algorithmId, fullSweepMode);
  return {
    supported: support[direction],
    reason: support.reasons[direction],
  };
}
