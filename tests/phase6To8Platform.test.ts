import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { buildRoadGraph } from '@/lib/data/buildGraph';
import { RawTurnRestriction, RoadWay } from '@/domain/types';
import {
  computeRoadAlternativeList,
  runGraphAlgorithm,
  verifyLegalGraphPath,
} from '@/lib/algorithms/graphVersions';
import {
  advancePlaybackByElapsedTime,
  resolvePresetDurationMs,
} from '@/lib/viz/playbackTiming';
import { buildSyntheticRoadNetwork } from '@/domain/benchmark/benchmarkEngine';
import { BUNDLED_DATASETS } from '@/infrastructure/datasets/bundledDatasets';
import { GET as roadsGET } from '@/app/api/roads/route';
import { resetOverpassServiceForTests } from '@/infrastructure/network/overpassService';
import { overpassLoadBalancer } from '@/infrastructure/network/loadBalancer';
import { roadsRateLimiter, upstreamRoadsRateLimiter } from '@/infrastructure/network/rateLimiter';
import { useSimStore } from '@/store/useSimStore';

function buildFixtureRoadGraph(ways: RoadWay[], restrictions: RawTurnRestriction[] = []) {
  return buildRoadGraph(ways, restrictions);
}

describe('Phase 6–8 Comprehensive Routing, Modes, Alternatives & Playback Tests', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    resetOverpassServiceForTests();
    overpassLoadBalancer.reset();
    roadsRateLimiter.reset();
    upstreamRoadsRateLimiter.reset();
  });

  it('distinguishes Minimum-Hop BFS from Shortest-Distance Dijkstra/A* and Fastest Route', () => {
    // Path A: 1 long slow residential hop (2000m @ 20 km/h)
    // Path B: 3 short fast primary hops totaling 900m @ 60 km/h
    const ways: RoadWay[] = [
      {
        id: 1,
        type: 'residential',
        maxspeed: 20,
        points: [
          [48.85, 2.35],
          [48.868, 2.35],
        ],
        nodeIds: [10, 40],
        name: 'Long Slow Detour',
      },
      {
        id: 2,
        type: 'primary',
        maxspeed: 60,
        points: [
          [48.85, 2.35],
          [48.8527, 2.353],
        ],
        nodeIds: [10, 20],
        name: 'Fast Seg 1',
      },
      {
        id: 3,
        type: 'primary',
        maxspeed: 60,
        points: [
          [48.8527, 2.353],
          [48.8554, 2.353],
        ],
        nodeIds: [20, 30],
        name: 'Fast Seg 2',
      },
      {
        id: 4,
        type: 'primary',
        maxspeed: 60,
        points: [
          [48.8554, 2.353],
          [48.8581, 2.35],
        ],
        nodeIds: [30, 40],
        name: 'Fast Seg 3',
      },
    ];
    const g = buildFixtureRoadGraph(ways);
    const s = g.osmNodeIds.indexOf(10);
    const t = g.osmNodeIds.indexOf(40);

    const bfsRun = runGraphAlgorithm('bfs', g, s, t, 'shortest', 'driving', 'full', 'forward');
    const dijkstraDist = runGraphAlgorithm('dijkstra', g, s, t, 'shortest', 'driving', 'full', 'forward');
    const astarFast = runGraphAlgorithm('astar', g, s, t, 'fastest', 'driving', 'full', 'forward');

    expect(bfsRun.found).toBe(true);
    expect(bfsRun.pathEdges.length).toBe(1); // Fewest hops = 1 edge
    expect(dijkstraDist.found).toBe(true);
    expect(dijkstraDist.pathEdges.length).toBe(3);
    expect(dijkstraDist.distanceMeters).toBeLessThan(bfsRun.distanceMeters);
    expect(astarFast.travelTimeSeconds).toBeLessThan(bfsRun.travelTimeSeconds);
  });

  it('prevents early bidirectional termination on suboptimal first-meeting corridor (mu bound)', () => {
    // Upper fast direct corridor that appears cheap initially vs short bridge with trap cost
    // Path 1 (first vertex to intersect in Bi-Dijkstra if broken): 10->11->14 cost 50+900 = 950m
    // Path 2 (slower initial leg, much cheaper overall): 10->12->13->14 cost 120+100+120 = 340m
    const ways: RoadWay[] = [
      {
        id: 1,
        type: 'primary',
        points: [
          [48.850, 2.350],
          [48.8505, 2.350],
        ],
        nodeIds: [10, 11],
      },
      {
        id: 2,
        type: 'primary',
        points: [
          [48.8505, 2.350],
          [48.8585, 2.350],
        ],
        nodeIds: [11, 14],
      },
      {
        id: 3,
        type: 'secondary',
        points: [
          [48.850, 2.350],
          [48.8511, 2.351],
        ],
        nodeIds: [10, 12],
      },
      {
        id: 4,
        type: 'secondary',
        points: [
          [48.8511, 2.351],
          [48.8520, 2.351],
        ],
        nodeIds: [12, 13],
      },
      {
        id: 5,
        type: 'secondary',
        points: [
          [48.8520, 2.351],
          [48.8531, 2.350],
        ],
        nodeIds: [13, 14],
      },
    ];
    const g = buildFixtureRoadGraph(ways);
    const s = g.osmNodeIds.indexOf(10);
    const t = g.osmNodeIds.indexOf(14);

    const uni = runGraphAlgorithm('dijkstra', g, s, t, 'shortest', 'driving', 'full', 'forward');
    const biDijkstra = runGraphAlgorithm(
      'bidirectional_dijkstra',
      g,
      s,
      t,
      'shortest',
      'driving',
      'full',
      'bidirectional',
      { explorationMode: 'efficient' }
    );
    const biAstarDeep = runGraphAlgorithm(
      'bidirectional_astar',
      g,
      s,
      t,
      'shortest',
      'driving',
      'full',
      'bidirectional',
      {
        explorationMode: 'deep',
        extendedExplorationPercent: 20,
      }
    );

    expect(uni.found).toBe(true);
    expect(biDijkstra.found).toBe(true);
    expect(biAstarDeep.found).toBe(true);
    expect(biDijkstra.distanceMeters).toBeCloseTo(uni.distanceMeters, 1);
    expect(biAstarDeep.distanceMeters).toBeCloseTo(uni.distanceMeters, 1);
    expect(biAstarDeep.optimalEstablishedAtEvent).toBeDefined();
    expect(verifyLegalGraphPath(g, biAstarDeep.pathNodes, biAstarDeep.pathEdges, 'driving').valid).toBe(true);
  });

  it('handles start === end, cyclic graphs, dead ends, and disconnected components safely', () => {
    const ways: RoadWay[] = [
      // Connected cycle + dead end spur
      {
        id: 1,
        type: 'residential',
        points: [
          [48.850, 2.350],
          [48.851, 2.350],
          [48.851, 2.351],
          [48.850, 2.350],
        ],
        nodeIds: [1, 2, 3, 1],
      },
      {
        id: 2,
        type: 'residential',
        points: [
          [48.851, 2.350],
          [48.853, 2.350],
        ],
        nodeIds: [2, 4], // dead end
      },
      // Isolated disconnected island
      {
        id: 3,
        type: 'residential',
        points: [
          [48.860, 2.360],
          [48.861, 2.361],
        ],
        nodeIds: [5, 6],
      },
    ];
    const g = buildFixtureRoadGraph(ways);
    const n1 = g.osmNodeIds.indexOf(1);
    const n5 = g.osmNodeIds.indexOf(5);

    // Start === End
    const sameRes = runGraphAlgorithm('astar', g, n1, n1, 'shortest', 'driving', 'full', 'forward');
    expect(sameRes.found).toBe(true);
    expect(sameRes.distanceMeters).toBe(0);
    expect(sameRes.pathEdges.length).toBe(0);

    // Disconnected
    const discRes = runGraphAlgorithm('bidirectional_dijkstra', g, n1, n5, 'shortest', 'driving', 'full', 'bidirectional');
    expect(discRes.found).toBe(false);
    expect(discRes.pathEdges.length).toBe(0);

    // Mode C Full Network Exploration explores cycle + dead end without entering disconnected island 5->6
    const n4 = g.osmNodeIds.indexOf(4);
    expect(n4).toBeGreaterThanOrEqual(0);
    const fullNet = runGraphAlgorithm('dijkstra', g, n1, n4, 'shortest', 'driving', 'full', 'forward', {
      explorationMode: 'full_network',
    });
    expect(fullNet.found).toBe(true);
    expect(fullNet.pathEdges.length).toBeGreaterThan(0);
    expect(fullNet.networkCoveragePercent).toBe(100);
    // Disconnected island 5->6 is outside start's reachable component
    expect(fullNet.reachableNodeCount).toBe(3);
  });

  it('computes valid K-shortest & diversity-filtered alternatives honoring turn restrictions', () => {
    const { ways } = buildSyntheticRoadNetwork(8, 8, 55);
    const g = buildRoadGraph(ways);
    const s = 0;
    const t = g.nodeCount - 1;

    const exactRes = computeRoadAlternativeList(g, s, t, 'shortest', 'driving', 5, false);
    expect(exactRes.alternatives.length).toBeGreaterThanOrEqual(2);
    expect(exactRes.mode).toBe('exact_k_shortest');
    for (let i = 0; i < exactRes.alternatives.length; i++) {
      const alt = exactRes.alternatives[i];
      expect(verifyLegalGraphPath(g, alt.pathNodes, alt.pathEdges, 'driving').valid).toBe(true);
      if (i > 0) {
        expect(alt.distanceMeters).toBeGreaterThanOrEqual(exactRes.alternatives[i - 1].distanceMeters - 1e-6);
        expect(alt.percentDiff).toBeGreaterThanOrEqual(0);
        expect(alt.sharedEdgeOverlapPercent).toBeGreaterThanOrEqual(0);
        expect(alt.sharedEdgeOverlapPercent).toBeLessThanOrEqual(100);
      }
    }

    const divRes = computeRoadAlternativeList(g, s, t, 'shortest', 'driving', 5, true);
    expect(divRes.mode).toBe('diversity_filtered');
    expect(divRes.alternatives.length).toBeGreaterThanOrEqual(1);
    for (let i = 1; i < divRes.alternatives.length; i++) {
      expect(divRes.alternatives[i].sharedEdgeOverlapPercent ?? 0).toBeLessThanOrEqual(85);
    }

    // Recording levels produce identical shortest path cost
    const recFull = runGraphAlgorithm('astar', g, s, t, 'shortest', 'driving', 'full', 'forward');
    const recCompact = runGraphAlgorithm('astar', g, s, t, 'shortest', 'driving', 'compact', 'forward');
    const recNone = runGraphAlgorithm('astar', g, s, t, 'shortest', 'driving', 'none', 'forward');
    expect(recFull.distanceMeters).toBeCloseTo(recCompact.distanceMeters, 2);
    expect(recFull.distanceMeters).toBeCloseTo(recNone.distanceMeters, 2);
  });

  it('maintains frame-rate independent elapsed-time playback across slow frames, speed changes & presets', () => {
    expect(resolvePresetDurationMs('quick_10s', 30, 5000, true)).toBe(10_000);
    expect(resolvePresetDurationMs('normal_30s', 30, 5000, true)).toBe(30_000);
    expect(resolvePresetDurationMs('detailed_60s', 30, 5000, true)).toBe(60_000);
    expect(resolvePresetDurationMs('deep_120s', 30, 5000, true)).toBe(120_000);
    expect(resolvePresetDurationMs('custom', 42, 5000, true)).toBe(42_000);

    // 600 frames of 16ms vs 30 slow frames of 320ms over 9.6s should land on exact same event index
    let idxFast = 0;
    let tFast = 0;
    for (let f = 0; f < 600; f++) {
      const s = advancePlaybackByElapsedTime({
        totalEvents: 5000,
        currentIndex: idxFast,
        activeElapsedMs: tFast,
        deltaMs: 16,
        preset: 'quick_10s',
        customDurationSec: 10,
        speedMultiplier: 1,
        isAutoSpeed: false,
        eventsPerFrame: 25,
        hasFinalPath: true,
      });
      idxFast = s.nextIndex;
      tFast = s.nextActiveElapsedMs;
    }

    let idxSlow = 0;
    let tSlow = 0;
    for (let f = 0; f < 30; f++) {
      const s = advancePlaybackByElapsedTime({
        totalEvents: 5000,
        currentIndex: idxSlow,
        activeElapsedMs: tSlow,
        deltaMs: 320,
        preset: 'quick_10s',
        customDurationSec: 10,
        speedMultiplier: 1,
        isAutoSpeed: false,
        eventsPerFrame: 25,
        hasFinalPath: true,
      });
      idxSlow = s.nextIndex;
      tSlow = s.nextActiveElapsedMs;
    }

    expect(idxFast).toBe(5000);
    expect(idxSlow).toBe(5000);

    // Instant completion jump
    const instant = advancePlaybackByElapsedTime({
      totalEvents: 4000,
      currentIndex: 100,
      activeElapsedMs: 250,
      deltaMs: 16,
      preset: 'normal_30s',
      customDurationSec: 30,
      speedMultiplier: 1,
      isInstant: true,
      isAutoSpeed: false,
      eventsPerFrame: 10,
      hasFinalPath: true,
    });
    expect(instant.finished).toBe(true);
    expect(instant.nextIndex).toBe(4000);
  });

  it('serves Central Paris bounding box via GET /api/roads with cache HIT and handles Overpass timeout remarks', async () => {
    const parisUrl =
      'http://localhost/api/roads?south=48.841761193502336&west=2.329646766706264&north=48.871438806497665&east=2.3747532332937356';

    const parisSampleWay = BUNDLED_DATASETS[0].roads[0];
    const mockElements = {
      elements: [
        ...parisSampleWay.points.map((pt, idx) => ({
          type: 'node',
          id: 1000 + idx,
          lat: pt[0],
          lon: pt[1],
        })),
        {
          type: 'way',
          id: parisSampleWay.id,
          nodes: parisSampleWay.points.map((_, idx) => 1000 + idx),
          tags: { highway: parisSampleWay.type, name: parisSampleWay.name || 'Rue Test' },
        },
      ],
    };
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      return new Response(JSON.stringify(mockElements), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const res1 = await roadsGET(new NextRequest(parisUrl));
    expect(res1.status).toBe(200);
    const body1 = await res1.json();
    expect(body1.roads.length).toBe(1);
    expect(body1.cached).toBe(false);

    // Second request hits server LRU cache directly with zero extra upstream call
    const res2 = await roadsGET(new NextRequest(parisUrl));
    expect(res2.status).toBe(200);
    expect(res2.headers.get('X-Cache')).toBe('HIT');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Test Overpass runtime remark timeout error on fresh bbox
    resetOverpassServiceForTests();
    overpassLoadBalancer.reset();
    upstreamRoadsRateLimiter.reset();
    fetchMock.mockImplementation(async () => {
      return new Response(
        JSON.stringify({
          elements: [],
          remark: 'runtime error: Query timed out in "recurse" at line 1 after 25 seconds.',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    const resErr = await roadsGET(
      new NextRequest('http://localhost/api/roads?south=48.80&west=2.30&north=48.81&east=2.31')
    );
    expect([502, 504]).toContain(resErr.status);
    const errJson = await resErr.json();
    expect(errJson.code).toBe('UPSTREAM_TIMEOUT');
  });

  it('supports Light, Dark, and System theme modes consistently in store state', () => {
    const origMatchMedia = globalThis.window?.matchMedia;
    const store = useSimStore.getState();
    expect(store.themeMode).toBe('system');

    store.setThemeMode('dark');
    expect(useSimStore.getState().themeMode).toBe('dark');
    expect(useSimStore.getState().darkMode).toBe(true);

    store.setThemeMode('light');
    expect(useSimStore.getState().themeMode).toBe('light');
    expect(useSimStore.getState().darkMode).toBe(false);

    store.setThemeMode('system');
    expect(useSimStore.getState().themeMode).toBe('system');
    if (origMatchMedia !== undefined && globalThis.window) {
      globalThis.window.matchMedia = origMatchMedia;
    }
  });
});
