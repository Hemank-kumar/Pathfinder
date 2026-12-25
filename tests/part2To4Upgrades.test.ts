import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { buildRoadGraph } from '@/lib/data/buildGraph';
import { RoadWay } from '@/domain/types';
import { runGraphAlgorithm } from '@/lib/algorithms/graphVersions';
import { EventCollector } from '@/lib/algorithms/graphVersions/types';
import {
  drawPartialProjectedEdge,
  ProjectedGeometry,
} from '@/lib/viz/explorationRenderer';
import {
  computeHeadingDeg,
  generateTurnByTurnInstructions,
  headingToCompass,
} from '@/domain/routing/turnByTurn';
import { buildDatasetCacheKey, datasetCache } from '@/infrastructure/cache/datasetCache';
import { useSimStore } from '@/store/useSimStore';

describe('Pathfinder 2.0 Upgrades (Parts 2–4)', () => {
  const loopWays: RoadWay[] = [
    {
      id: 1,
      type: 'residential',
      name: 'Alpha St',
      points: [
        [48.850, 2.340],
        [48.852, 2.340],
      ],
      nodeIds: [1, 2],
    },
    {
      id: 2,
      type: 'residential',
      name: 'Beta Ave',
      points: [
        [48.852, 2.340],
        [48.852, 2.343],
      ],
      nodeIds: [2, 3],
    },
    {
      id: 3,
      type: 'residential',
      name: 'Gamma Blvd',
      points: [
        [48.852, 2.343],
        [48.850, 2.343],
      ],
      nodeIds: [3, 4],
    },
    {
      id: 4,
      type: 'residential',
      name: 'Delta Rd',
      points: [
        [48.850, 2.343],
        [48.850, 2.340],
      ],
      nodeIds: [4, 1],
    },
    // Walking-only alley connected to node 2
    {
      id: 5,
      type: 'footway',
      name: 'Secret Footpath',
      points: [
        [48.852, 2.340],
        [48.854, 2.340],
      ],
      nodeIds: [2, 5],
    },
  ];

  beforeEach(() => {
    useSimStore.getState().resetSimulation();
    useSimStore.setState({
      travelProfile: 'driving',
      fullSweepMode: false,
      bounds: null,
      roadGraph: null,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('EventCollector records clamped edgeFractions parallel to edgeIds', () => {
    const collector = new EventCollector(8, 'full');
    collector.record(0, 1, 2, 1, 0.45);
    collector.record(1, 2, 3, 0, 1.5);
    collector.record(2, 3, 4, 0, -0.2);

    const out = collector.finish();
    expect(out.edgeFractions.length).toBe(3);
    expect(out.edgeFractions[0]).toBeCloseTo(0.45, 5);
    expect(out.edgeFractions[1]).toBe(1.0);
    expect(out.edgeFractions[2]).toBe(0.0);
  });

  it('drawPartialProjectedEdge interpolates segment-length-weighted polylines in forward & reverse', () => {
    const projected: ProjectedGeometry = {
      offsets: new Int32Array([0, 6]),
      // Two segments: (0,0)->(100,0) len=100, (100,0)->(100,100) len=100; total=200
      points: new Float32Array([0, 0, 100, 0, 100, 100]),
      edgeBBoxes: new Float32Array([0, 0, 100, 100]),
    };

    const calls: Array<{ op: string; x: number; y: number }> = [];
    const mockCtx = {
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      stroke: vi.fn(),
      moveTo: (x: number, y: number) => calls.push({ op: 'M', x, y }),
      lineTo: (x: number, y: number) => calls.push({ op: 'L', x, y }),
      lineWidth: 1,
      lineCap: 'round',
      lineJoin: 'round',
      strokeStyle: '#000',
    } as unknown as CanvasRenderingContext2D;

    // Forward 0.25 => 50px along first segment => (50, 0)
    drawPartialProjectedEdge(mockCtx, 0, 0.25, projected, '#f59e0b', 2, 1);
    expect(calls[0]).toEqual({ op: 'M', x: 0, y: 0 });
    expect(calls[1].x).toBeCloseTo(50, 4);
    expect(calls[1].y).toBeCloseTo(0, 4);

    // Reverse 0.75 => 150px starting from (100,100) -> passes (100,0) -> reaches (50,0)
    calls.length = 0;
    drawPartialProjectedEdge(mockCtx, 0, 0.75, projected, '#f59e0b', 2, 1, undefined, true);
    expect(calls[0]).toEqual({ op: 'M', x: 100, y: 100 });
    expect(calls[1]).toEqual({ op: 'L', x: 100, y: 0 });
    expect(calls[2].x).toBeCloseTo(50, 4);
    expect(calls[2].y).toBeCloseTo(0, 4);
  });

  it('Full Network Sweep (full_bfs & full_dfs) traverses every reachable edge respecting travelProfile & contract', () => {
    const graph = buildRoadGraph(loopWays);
    // Start at node 0 (OSM node 1)
    const sweepDrive = runGraphAlgorithm('full_bfs', graph, 0, 0, 'shortest', 'driving', 'full');
    expect(sweepDrive.found).toBe(true);
    expect(sweepDrive.pathNodes.length).toBe(0);
    expect(sweepDrive.pathEdges.length).toBe(0);
    expect(sweepDrive.distanceMeters).toBe(0);
    expect(sweepDrive.travelTimeSeconds).toBe(0);
    // 4 two-way driving roads = 8 directed edges; excludes walking footpath
    expect(sweepDrive.exploredEdgeCount).toBe(8);
    expect(sweepDrive.edgeIds.length).toBe(8);

    const sweepWalkDfs = runGraphAlgorithm('full_dfs', graph, 0, 0, 'shortest', 'walking', 'full');
    expect(sweepWalkDfs.found).toBe(true);
    expect(sweepWalkDfs.pathEdges.length).toBe(0);
    // Walking reaches all 5 two-way ways = 10 directed edges
    expect(sweepWalkDfs.exploredEdgeCount).toBe(10);
  });

  it('Turn-by-turn instruction generator computes bearings, turns, and road names cleanly', () => {
    const routeWays: RoadWay[] = [
      {
        id: 10,
        type: 'primary',
        name: 'North Main St',
        points: [
          [48.850, 2.340],
          [48.851, 2.340],
        ],
        nodeIds: [1, 2],
      },
      {
        id: 11,
        type: 'primary',
        name: 'North Main St',
        points: [
          [48.851, 2.340],
          [48.852, 2.340],
        ],
        nodeIds: [2, 3],
      },
      {
        id: 12,
        type: 'secondary',
        name: 'East Oak Ave',
        points: [
          [48.852, 2.340],
          [48.852, 2.343],
        ],
        nodeIds: [3, 4],
      },
    ];

    const graph = buildRoadGraph(routeWays);
    const run = runGraphAlgorithm('dijkstra', graph, 0, 3, 'shortest', 'driving', 'full');
    expect(run.found).toBe(true);

    const steps = generateTurnByTurnInstructions(graph, run.pathEdges, 'driving');
    expect(headingToCompass(computeHeadingDeg(48.85, 2.34, 48.851, 2.34))).toBe('N');
    // Segment 1 & 2 share 'North Main St' going straight North, then right onto 'East Oak Ave', then Arrive
    expect(steps.length).toBe(3);
    expect(steps[0].maneuver).toBe('depart');
    expect(steps[0].text).toBe('Head N on North Main St');
    expect(steps[1].maneuver).toBe('right');
    expect(steps[1].text).toBe('Turn right onto East Oak Ave');
    expect(steps[2].maneuver).toBe('arrive');
  });

  it('fetchRoadsForBounds keys cache by active travelProfile and does not teleport outside endpoints', async () => {
    const bounds = { south: 48.850, west: 2.340, north: 48.855, east: 2.345 };
    const drivingKey = buildDatasetCacheKey({ bounds, providerId: 'overpass', profile: 'driving' });
    const cyclingKey = buildDatasetCacheKey({ bounds, providerId: 'overpass', profile: 'cycling' });
    expect(drivingKey).not.toBe(cyclingKey);

    const getNetSpy = vi.spyOn(datasetCache, 'getNetwork').mockResolvedValue(null);
    vi.spyOn(datasetCache, 'putNetwork').mockResolvedValue({
      key: cyclingKey,
      label: 'mock',
      providerId: 'overpass',
      bounds,
      nodeCount: 5,
      edgeCount: 10,
      componentCount: 1,
      roadCount: 5,
      byteSize: 1024,
      createdAt: Date.now(),
      lastAccessedAt: Date.now(),
      expiresAt: Date.now() + 60_000,
      source: 'osm',
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          success: true,
          roads: loopWays,
          turnRestrictions: [],
        }),
      }))
    );

    const outsideStart = { lat: 48.900, lng: 2.500 }; // Clearly outside bounds
    const insideEnd = { lat: 48.852, lng: 2.340 }; // Inside bounds
    useSimStore.setState({
      travelProfile: 'cycling',
      startCoord: outsideStart,
      endCoord: insideEnd,
    });

    const ok = await useSimStore
      .getState()
      .fetchRoadsForBounds(bounds, { preserveEndpoints: true });

    expect(ok).toBe(true);
    expect(getNetSpy).toHaveBeenCalledWith(cyclingKey);

    const postState = useSimStore.getState();
    // Outside endpoint must preserve original coord and have nodeId === null (no teleport!)
    expect(postState.startCoord).toEqual(outsideStart);
    expect(postState.startNodeId).toBeNull();
    // Inside endpoint snaps cleanly
    expect(postState.endNodeId).not.toBeNull();
  });
});
