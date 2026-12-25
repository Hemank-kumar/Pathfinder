import { describe, it, expect } from 'vitest';
import { buildRoadGraph } from '@/lib/data/buildGraph';
import { RawTurnRestriction, RoadWay } from '@/domain/types';
import { runGraphAlgorithm } from '@/lib/algorithms/graphVersions';
import { getDirectionSupport } from '@/domain/routing/directionSupport';
import {
  computeDirectionalProgress,
  computeEdgeExplorationStates,
  resolveEdgeRenderCategory,
} from '@/domain/routing/edgeExplorationState';

describe('Task 6 — Dual-Direction & Reverse Exploration Modes', () => {
  // Directed diamond with asymmetric one-way shortcut vs legal multi-hop detour:
  // Nodes 1 -> 2 (500m), 2 -> 3 (one-way REVERSE only: 3 -> 2, 100m!)
  // Legal forward route 1 -> 2 -> 4 -> 3 (500 + 250 + 250 = ~1000m)
  const oneWayNetwork: RoadWay[] = [
    {
      id: 10,
      type: 'primary',
      name: 'Entry Rd',
      points: [
        [48.850, 2.340],
        [48.852, 2.340],
      ],
      nodeIds: [1, 2],
    },
    {
      id: 11,
      type: 'primary',
      name: 'OneWay Wrong Way',
      oneway: 'yes',
      // Directed from node 3 -> node 2 (so 2 -> 3 is illegal for driving!)
      points: [
        [48.854, 2.340],
        [48.852, 2.340],
      ],
      nodeIds: [3, 2],
    },
    {
      id: 12,
      type: 'secondary',
      name: 'Detour East',
      points: [
        [48.852, 2.340],
        [48.853, 2.343],
      ],
      nodeIds: [2, 4],
    },
    {
      id: 13,
      type: 'secondary',
      name: 'Detour North',
      points: [
        [48.853, 2.343],
        [48.854, 2.340],
      ],
      nodeIds: [4, 3],
    },
  ];

  // Stopping-condition graph:
  // Short top path via N2 (1->2->3) vs slightly shorter bottom detour whose edge count is smaller/asymmetric:
  // Actually make top direct path 1 -> 2 (300m), 2 -> 4 (800m) = 1100m (first meeting candidate!)
  // vs bottom optimal path 1 -> 3 (400m), 3 -> 5 (150m), 5 -> 4 (150m) = 700m!
  // On 1st step: 1 settles 2 (dist 300) and 4 settles 2 (dist 800) => first meeting bestMu = 1100,
  // while bottom path takes 3 edges (dist 700) settled AFTER 1100 is already discovered!
  const stoppingGraphWays: RoadWay[] = [
    {
      id: 101,
      type: 'primary',
      name: 'Top First-Meet W',
      points: [
        [48.850, 2.340],
        [48.850, 2.344], // ~290m East
      ],
      nodeIds: [1, 2],
    },
    {
      id: 102,
      type: 'primary',
      name: 'Top First-Meet E',
      points: [
        [48.850, 2.344],
        [48.850, 2.355], // ~800m East
      ],
      nodeIds: [2, 4],
    },
    {
      id: 103,
      type: 'primary',
      name: 'Bottom Leg A',
      points: [
        [48.850, 2.340],
        [48.8505, 2.343],
      ],
      nodeIds: [1, 3],
    },
    {
      id: 104,
      type: 'primary',
      name: 'Bottom Leg B',
      points: [
        [48.8505, 2.343],
        [48.8505, 2.346],
      ],
      nodeIds: [3, 5],
    },
    {
      id: 105,
      type: 'primary',
      name: 'Bottom Leg C',
      points: [
        [48.8505, 2.346],
        [48.850, 2.348],
      ],
      nodeIds: [5, 6],
    },
    {
      id: 106,
      type: 'primary',
      name: 'Bottom Leg D',
      points: [
        [48.850, 2.348],
        [48.850, 2.355],
      ],
      nodeIds: [6, 4],
    },
  ];

  // Stopping-condition graph:
  // Nodes 1 (2.340) -> 3 -> 5 -> 6 -> 4 (2.350): 4 short hops totaling ~730m East.
  // Trap node 2 is 100m West (2.3386): 1->2 (~100m) + 2->4 (~830m) = ~930m.
  // Forward pops node 2 first (100m < 182m), discovering first meeting candidate 930m,
  // while stopping condition must continue until optimal 730m path is proved!
  const trueSuboptimalMeetWays: RoadWay[] = [
    {
      id: 201,
      type: 'residential',
      name: 'Fast Start Trap West',
      points: [
        [48.850, 2.340],
        [48.850, 2.3386],
      ],
      nodeIds: [1, 2],
    },
    {
      id: 202,
      type: 'residential',
      name: 'Long Return Trap East',
      points: [
        [48.850, 2.3386],
        [48.850, 2.350],
      ],
      nodeIds: [2, 4],
    },
    {
      id: 203,
      type: 'primary',
      name: 'Direct Seg 1',
      points: [
        [48.850, 2.340],
        [48.850, 2.3425],
      ],
      nodeIds: [1, 3],
    },
    {
      id: 204,
      type: 'primary',
      name: 'Direct Seg 2',
      points: [
        [48.850, 2.3425],
        [48.850, 2.345],
      ],
      nodeIds: [3, 5],
    },
    {
      id: 205,
      type: 'primary',
      name: 'Direct Seg 3',
      points: [
        [48.850, 2.345],
        [48.850, 2.3475],
      ],
      nodeIds: [5, 6],
    },
    {
      id: 206,
      type: 'primary',
      name: 'Direct Seg 4',
      points: [
        [48.850, 2.3475],
        [48.850, 2.350],
      ],
      nodeIds: [6, 4],
    },
  ];

  it('Respects one-way streets identically across Forward, Reverse, and Bidirectional modes', () => {
    const graph = buildRoadGraph(oneWayNetwork);
    const startIdx = Array.from(graph.osmNodeIds).indexOf(1);
    const endIdx = Array.from(graph.osmNodeIds).indexOf(3);

    const fwdAStar = runGraphAlgorithm('astar', graph, startIdx, endIdx, 'shortest', 'driving', 'full', 'forward');
    const revAStar = runGraphAlgorithm('astar', graph, startIdx, endIdx, 'shortest', 'driving', 'full', 'reverse');
    const biAStar = runGraphAlgorithm('astar', graph, startIdx, endIdx, 'shortest', 'driving', 'full', 'bidirectional');

    const fwdDijk = runGraphAlgorithm('dijkstra', graph, startIdx, endIdx, 'shortest', 'driving', 'full', 'forward');
    const revDijk = runGraphAlgorithm('dijkstra', graph, startIdx, endIdx, 'shortest', 'driving', 'full', 'reverse');
    const biDijk = runGraphAlgorithm('dijkstra', graph, startIdx, endIdx, 'shortest', 'driving', 'full', 'bidirectional');

    // Every driving run MUST take legal 3-edge detour 1 -> 2 -> 4 -> 3 (never 2-edge wrong way 1 -> 2 -> 3)
    for (const run of [fwdAStar, revAStar, biAStar, fwdDijk, revDijk, biDijk]) {
      expect(run.found).toBe(true);
      expect(run.pathEdges.length).toBe(3);
      expect(run.pathNodes[0]).toBe(startIdx);
      expect(run.pathNodes[run.pathNodes.length - 1]).toBe(endIdx);
      expect(run.distanceMeters).toBeCloseTo(fwdDijk.distanceMeters, 1);
    }

    // Reverse mode emits direction=1 (End -> Start), yet reconstructs path Start -> End
    expect(revAStar.explorationDirection).toBe('reverse');
    expect(Array.from(revAStar.directions ?? []).every((d) => d === 1)).toBe(true);

    // Bidirectional emits both 0 (forward) and 1 (reverse) events and sets meetingNode
    expect(biDijk.explorationDirection).toBe('bidirectional');
    expect(Array.from(biDijk.directions ?? []).some((d) => d === 0)).toBe(true);
    expect(Array.from(biDijk.directions ?? []).some((d) => d === 1)).toBe(true);
    expect(biDijk.meetingNode).toBeGreaterThanOrEqual(0);
  });

  it('Enforces stopping condition so early suboptimal meeting does not preempt shorter path', () => {
    const graph = buildRoadGraph(trueSuboptimalMeetWays);
    const s = Array.from(graph.osmNodeIds).indexOf(1);
    const t = Array.from(graph.osmNodeIds).indexOf(4);

    const optDijk = runGraphAlgorithm('dijkstra', graph, s, t, 'shortest', 'driving', 'full', 'forward');
    const biDijk = runGraphAlgorithm('dijkstra', graph, s, t, 'shortest', 'driving', 'full', 'bidirectional');
    const optAStar = runGraphAlgorithm('astar', graph, s, t, 'shortest', 'driving', 'full', 'forward');
    const biAStar = runGraphAlgorithm('astar', graph, s, t, 'shortest', 'driving', 'full', 'bidirectional');

    expect(optDijk.found).toBe(true);
    expect(optDijk.pathEdges.length).toBe(4); // Must choose 4-hop Direct highway, NOT 2-hop Trap
    expect(biDijk.distanceMeters).toBeCloseTo(optDijk.distanceMeters, 1);
    expect(biAStar.distanceMeters).toBeCloseTo(optAStar.distanceMeters, 1);
  });

  it('Honors OSM turn restrictions in Forward, Reverse, and Bidirectional Dijkstra/A*', () => {
    const turnWays: RoadWay[] = [
      {
        id: 1,
        type: 'primary',
        name: 'Way 1',
        points: [
          [48.850, 2.340],
          [48.851, 2.340],
        ],
        nodeIds: [1, 2],
      },
      {
        id: 2,
        type: 'primary',
        name: 'Way 2 (Forbidden after Way 1)',
        points: [
          [48.851, 2.340],
          [48.851, 2.342],
        ],
        nodeIds: [2, 3],
      },
      {
        id: 3,
        type: 'secondary',
        name: 'Detour Loop A',
        points: [
          [48.851, 2.340],
          [48.852, 2.340],
        ],
        nodeIds: [2, 4],
      },
      {
        id: 4,
        type: 'secondary',
        name: 'Detour Loop B',
        points: [
          [48.852, 2.340],
          [48.852, 2.342],
        ],
        nodeIds: [4, 5],
      },
      {
        id: 5,
        type: 'secondary',
        name: 'Detour Loop C',
        points: [
          [48.852, 2.342],
          [48.851, 2.342],
        ],
        nodeIds: [5, 3],
      },
    ];
    const restrictions: RawTurnRestriction[] = [
      {
        id: 99,
        fromWayId: 1,
        viaNodeOsmId: 2,
        toWayId: 2,
        kind: 'no_right_turn',
      },
    ];

    const graph = buildRoadGraph(turnWays, restrictions);
    const s = Array.from(graph.osmNodeIds).indexOf(1);
    const t = Array.from(graph.osmNodeIds).indexOf(3);

    const fwdDijk = runGraphAlgorithm('dijkstra', graph, s, t, 'shortest', 'driving', 'full', 'forward');
    const revDijk = runGraphAlgorithm('dijkstra', graph, s, t, 'shortest', 'driving', 'full', 'reverse');
    const biDijk = runGraphAlgorithm('dijkstra', graph, s, t, 'shortest', 'driving', 'full', 'bidirectional');
    const revAStar = runGraphAlgorithm('astar', graph, s, t, 'shortest', 'driving', 'full', 'reverse');
    const biAStar = runGraphAlgorithm('astar', graph, s, t, 'shortest', 'driving', 'full', 'bidirectional');

    for (const run of [fwdDijk, revDijk, biDijk, revAStar, biAStar]) {
      expect(run.found).toBe(true);
      // Direct 1->2->3 would be 2 edges; forbidden turn forces 4-edge legal detour!
      expect(run.pathEdges.length).toBe(4);
      expect(run.distanceMeters).toBeCloseTo(fwdDijk.distanceMeters, 1);
    }
  });

  it('EdgeExplorationState reducer & DirectionSupport matrix accurately classify dual-direction state', () => {
    const graph = buildRoadGraph(stoppingGraphWays);
    const s = Array.from(graph.osmNodeIds).indexOf(1);
    const t = Array.from(graph.osmNodeIds).indexOf(4);

    const biRun = runGraphAlgorithm('dijkstra', graph, s, t, 'shortest', 'driving', 'full', 'bidirectional');
    expect(biRun.found).toBe(true);

    const midIndex = Math.max(2, Math.floor(biRun.edgeIds.length / 2));
    const statesMid = computeEdgeExplorationStates(biRun, midIndex, 3, false);
    expect(statesMid.size).toBeGreaterThan(0);

    const progress = computeDirectionalProgress(biRun, midIndex);
    expect(progress.forwardExplored + progress.reverseExplored).toBe(midIndex);

    const statesFull = computeEdgeExplorationStates(biRun, biRun.edgeIds.length, 3, true);
    const pathEid = biRun.pathEdges[0];
    expect(resolveEdgeRenderCategory(pathEid, statesFull.get(pathEid), biRun.meetingEdge)).toBe('path');
    expect(
      resolveEdgeRenderCategory(99, { forward: 'explored', reverse: 'explored' }, -1)
    ).toBe('blended');
    expect(
      resolveEdgeRenderCategory(77, { forward: 'explored', reverse: 'frontier' }, 77)
    ).toBe('meeting');

    // Verify matrix gating rules
    expect(getDirectionSupport('astar').bidirectional).toBe(true);
    expect(getDirectionSupport('dfs').bidirectional).toBe(false);
    expect(getDirectionSupport('weighted_astar').bidirectional).toBe(false);
    expect(getDirectionSupport('full_bfs', true).reverse).toBe(false);
  });
});
