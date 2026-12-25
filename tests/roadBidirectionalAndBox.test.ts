import { describe, expect, it } from 'vitest';
import { buildSyntheticRoadNetwork } from '@/domain/benchmark/benchmarkEngine';
import { buildRoadGraph } from '@/lib/data/buildGraph';
import { runGraphAlgorithm } from '@/lib/algorithms/graphVersions';
import { mulberry32 } from '@/domain/scenario/scenarioEngine';
import { BUNDLED_DATASETS } from '@/infrastructure/datasets/bundledDatasets';
import {
  guaranteesRoadCostOptimality,
  UnifiedAlgorithmId,
} from '@/domain/routing/registry';
import {
  computeEnlargedBounds,
  computeGenerousCorridorBounds,
  doesRouteTouchGraphBoundary,
} from '@/domain/routing/boxOrchestration';
import {
  AUTO_PLAYBACK_MAX_MS,
  AUTO_PLAYBACK_MIN_MS,
  computeAutoPlaybackPlan,
} from '@/lib/viz/playbackTiming';
import { useSimStore } from '@/store/useSimStore';
import { RoadWay } from '@/domain/types';

describe('Road Routing Optimality (100+ Random Pairs), Margin Expansion & Auto Playback', () => {
  it('defaults simulator store to bidirectional_astar', () => {
    expect(useSimStore.getState().algorithm).toBe('bidirectional_astar');
  });

  it('matches one-way Dijkstra path cost across 120 random start/end pairs in both shortest & fastest modes', () => {
    const { ways } = buildSyntheticRoadNetwork(25, 25, 99);
    const synGraph = buildRoadGraph(ways);
    const rand = mulberry32(2026);
    const pairs: Array<[number, number]> = [];
    while (pairs.length < 120) {
      const s = Math.floor(rand() * synGraph.nodeCount);
      const t = Math.floor(rand() * synGraph.nodeCount);
      if (s !== t) pairs.push([s, t]);
    }

    for (const mode of ['shortest', 'fastest'] as const) {
      for (const [s, t] of pairs) {
        const ref = runGraphAlgorithm('dijkstra', synGraph, s, t, mode, 'driving', 'none');
        const biAstar = runGraphAlgorithm(
          'bidirectional_astar',
          synGraph,
          s,
          t,
          mode,
          'driving',
          'none'
        );

        expect(biAstar.found).toBe(ref.found);
        if (ref.found) {
          const refCost = mode === 'shortest' ? ref.distanceMeters : ref.travelTimeSeconds;
          const biCost = mode === 'shortest' ? biAstar.distanceMeters : biAstar.travelTimeSeconds;
          expect(biCost).toBeCloseTo(refCost, 2);
          expect(biAstar.pathNodes[0]).toBe(s);
          expect(biAstar.pathNodes[biAstar.pathNodes.length - 1]).toBe(t);
        }
      }
    }
  });

  it('matches one-way Dijkstra across 100 random pairs on bundled Paris graph with turn restrictions & one-ways', () => {
    const paris = buildRoadGraph(
      BUNDLED_DATASETS[0].roads,
      BUNDLED_DATASETS[0].turnRestrictions
    );
    const rand = mulberry32(777);
    const pairs: Array<[number, number]> = [];
    while (pairs.length < 100) {
      const s = Math.floor(rand() * paris.nodeCount);
      const t = Math.floor(rand() * paris.nodeCount);
      if (s !== t) pairs.push([s, t]);
    }

    for (const mode of ['shortest', 'fastest'] as const) {
      for (const [s, t] of pairs) {
        const ref = runGraphAlgorithm('dijkstra', paris, s, t, mode, 'driving', 'none');
        const biAstar = runGraphAlgorithm(
          'bidirectional_astar',
          paris,
          s,
          t,
          mode,
          'driving',
          'none'
        );
        expect(biAstar.found).toBe(ref.found);
        if (ref.found) {
          const refCost = mode === 'shortest' ? ref.distanceMeters : ref.travelTimeSeconds;
          const biCost = mode === 'shortest' ? biAstar.distanceMeters : biAstar.travelTimeSeconds;
          expect(biCost).toBeCloseTo(refCost, 2);
        }
      }
    }
  });

  it('honors directed one-way streets in reverse search (never traverses against oneway)', () => {
    // 0 -> 1 -> 2 is strictly oneway=yes; only way back 2 -> 0 is via lower residential loop 2 -> 3 -> 0
    const ways: RoadWay[] = [
      {
        id: 1,
        type: 'primary',
        oneway: 'yes',
        points: [
          [48.850, 2.350],
          [48.850, 2.353],
          [48.850, 2.356],
        ],
        nodeIds: [10, 11, 12],
      },
      {
        id: 2,
        type: 'residential',
        oneway: 'yes',
        points: [
          [48.850, 2.356],
          [48.847, 2.353],
        ],
        nodeIds: [12, 13],
      },
      {
        id: 3,
        type: 'residential',
        oneway: 'yes',
        points: [
          [48.847, 2.353],
          [48.850, 2.350],
        ],
        nodeIds: [13, 10],
      },
    ];
    const g = buildRoadGraph(ways);
    // Route from 12 -> 10 cannot go backward on oneway primary 12 -> 11 -> 10; must go 12 -> 13 -> 10
    const findNode = (osmId: number) => Array.from(g.osmNodeIds).indexOf(osmId);
    const n12 = findNode(12);
    const n10 = findNode(10);
    const n13 = findNode(13);

    const dij = runGraphAlgorithm('dijkstra', g, n12, n10, 'shortest', 'driving', 'none');
    const biAstar = runGraphAlgorithm(
      'bidirectional_astar',
      g,
      n12,
      n10,
      'shortest',
      'driving',
      'none'
    );
    expect(dij.found).toBe(true);
    expect(biAstar.found).toBe(true);
    expect(Array.from(biAstar.pathNodes)).toEqual([n12, n13, n10]);
    expect(biAstar.distanceMeters).toBeCloseTo(dij.distanceMeters, 2);
  });

  it('distinguishes weighted-optimal algorithms from hop-only / non-optimal algorithms', () => {
    const optimal: UnifiedAlgorithmId[] = [
      'bidirectional_astar',
      'astar',
      'dijkstra',
      'bidirectional_dijkstra',
      'yens_k_shortest',
      'lpa_star',
      'd_star_lite',
    ];
    const nonOptimal: UnifiedAlgorithmId[] = [
      'bfs',
      'bidirectional_bfs',
      'dfs',
      'greedy',
      'weighted_astar',
      'full_bfs',
      'full_dfs',
    ];

    for (const id of optimal) expect(guaranteesRoadCostOptimality(id)).toBe(true);
    for (const id of nonOptimal) expect(guaranteesRoadCostOptimality(id)).toBe(false);
  });

  it('creates generous corridor bounds and detects routes touching the clipped box perimeter', () => {
    const s = { lat: 48.855, lng: 2.35 };
    const e = { lat: 48.858, lng: 2.36 };
    const corridor = computeGenerousCorridorBounds(s, e);
    expect(corridor.north - e.lat).toBeGreaterThanOrEqual(0.005);
    expect(s.lat - corridor.south).toBeGreaterThanOrEqual(0.005);
    expect(corridor.east - e.lng).toBeGreaterThanOrEqual(0.0065);
    expect(s.lng - corridor.west).toBeGreaterThanOrEqual(0.0065);

    const enlarged = computeEnlargedBounds(corridor, 1.45);
    expect(enlarged.north).toBeGreaterThan(corridor.north);
    expect(enlarged.south).toBeLessThan(corridor.south);

    // Graph where intermediate detour node sits right on the northern boundary
    const boundaryWays: RoadWay[] = [
      {
        id: 50,
        type: 'primary',
        points: [
          [48.852, 2.350],
          [48.8599, 2.355],
          [48.852, 2.360],
        ],
        nodeIds: [1, 2, 3],
      },
    ];
    const bGraph = buildRoadGraph(boundaryWays);
    const tightBox = { south: 48.850, north: 48.860, west: 2.345, east: 2.365 };
    const n1 = Array.from(bGraph.osmNodeIds).indexOf(1);
    const n3 = Array.from(bGraph.osmNodeIds).indexOf(3);
    const run = runGraphAlgorithm('bidirectional_astar', bGraph, n1, n3, 'shortest', 'driving', 'none');

    expect(doesRouteTouchGraphBoundary(bGraph, tightBox, run)).toBe(true);
    expect(doesRouteTouchGraphBoundary(bGraph, enlargeBoundsSafe(tightBox), run)).toBe(false);
  });

  it('scales Auto (8-15s) eventsPerFrame without capping at 60 across small and massive event counts', () => {
    for (const total of [50, 800, 10_000, 110_000, 250_000]) {
      for (const hasFinalPath of [true, false]) {
        const plan = computeAutoPlaybackPlan(total, hasFinalPath);
        expect(plan.targetTotalMs).toBeGreaterThanOrEqual(AUTO_PLAYBACK_MIN_MS);
        expect(plan.targetTotalMs).toBeLessThanOrEqual(AUTO_PLAYBACK_MAX_MS);
        expect(plan.eventsPerFrame).toBeGreaterThanOrEqual(1);
      }
    }

    const hugePlan = computeAutoPlaybackPlan(110_000, true);
    expect(hugePlan.eventsPerFrame).toBeGreaterThan(60);
  });
});

function enlargeBoundsSafe(b: { south: number; north: number; west: number; east: number }) {
  return computeEnlargedBounds(b, 1.8);
}
