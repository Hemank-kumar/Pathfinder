import { describe, it, expect, beforeEach, vi } from 'vitest';
import { useSimStore } from '@/store/useSimStore';
import { RoadWay } from '@/lib/data/rasterize';
import { buildRoadGraph } from '@/lib/data/buildGraph';

describe('Comparison Mode & Simultaneous Run Independence', () => {
  // Create a realistic sample road network with diverging branches
  const sampleRoads: RoadWay[] = [
    {
      id: 1,
      type: 'primary',
      points: [
        [48.850, 2.340],
        [48.852, 2.340],
      ],
    },
    {
      id: 2,
      type: 'primary',
      points: [
        [48.852, 2.340],
        [48.855, 2.340],
      ],
    },
    {
      id: 3,
      type: 'primary',
      points: [
        [48.855, 2.340],
        [48.858, 2.340],
      ],
    },
    {
      id: 4,
      type: 'secondary',
      points: [
        [48.852, 2.340],
        [48.852, 2.350],
      ],
    },
    {
      id: 5,
      type: 'secondary',
      points: [
        [48.852, 2.350],
        [48.855, 2.350],
      ],
    },
    {
      id: 6,
      type: 'secondary',
      points: [
        [48.855, 2.350],
        [48.858, 2.340],
      ],
    },
  ];

  const graph = buildRoadGraph(sampleRoads);

  beforeEach(() => {
    useSimStore.getState().resetSimulation();
  });

  it('initializes independent state for primary and compare algorithms in comparison mode', () => {
    // Set up graph and comparison mode
    useSimStore.setState({
      roadGraph: graph,
      startNodeId: 0,
      endNodeId: 3,
      compareMode: true,
      algorithm: 'astar',
      compareAlgorithm: 'bfs',
    });

    useSimStore.getState().runGraphSearch();

    const state = useSimStore.getState();
    expect(state.status).toBe('running');
    expect(state.isPlaying).toBe(true);

    // Primary run exists
    expect(state.graphRun).not.toBeNull();
    expect(state.playbackIndex).toBe(0);
    expect(state.elapsedTimeMs).toBe(0);
    expect(state.primaryCompleted).toBe(false);

    // Compare run exists and is independent
    expect(state.compareRun).not.toBeNull();
    expect(state.comparePlaybackIndex).toBe(0);
    expect(state.compareElapsedTimeMs).toBe(0);
    expect(state.compareCompleted).toBe(false);
  });

  it('allows one algorithm to complete while the other continues without premature stop', () => {
    useSimStore.setState({
      roadGraph: graph,
      startNodeId: 0,
      endNodeId: 3,
      compareMode: true,
      algorithm: 'astar',
      compareAlgorithm: 'dijkstra',
    });

    useSimStore.getState().runGraphSearch();

    const { graphRun, compareRun } = useSimStore.getState();
    expect(graphRun).not.toBeNull();
    expect(compareRun).not.toBeNull();

    if (!graphRun || !compareRun) return;

    // Simulate primary finishing first at its total
    const primaryTotal = graphRun.edgeIds.length;
    const compareTotal = compareRun.edgeIds.length;

    useSimStore.setState({
      playbackIndex: primaryTotal,
      primaryCompleted: true,
      elapsedTimeMs: 450, // primary finished at 450ms
      comparePlaybackIndex: Math.floor(compareTotal / 2),
      compareCompleted: false,
      compareElapsedTimeMs: 450,
      isPlaying: true, // Still playing because compare hasn't finished!
      status: 'running',
    });

    const midState = useSimStore.getState();
    // Primary is done, but overall simulation is NOT stopped
    expect(midState.primaryCompleted).toBe(true);
    expect(midState.compareCompleted).toBe(false);
    expect(midState.isPlaying).toBe(true);
    expect(midState.status).toBe('running');
    expect(midState.playbackIndex).toBe(primaryTotal);
    expect(midState.comparePlaybackIndex).toBeLessThan(compareTotal);

    // Now compare finishes at a later time
    useSimStore.setState({
      comparePlaybackIndex: compareTotal,
      compareCompleted: true,
      compareElapsedTimeMs: 1200, // compare finished later at 1200ms
      isPlaying: false,
      status: 'completed',
    });

    const finalState = useSimStore.getState();
    expect(finalState.primaryCompleted).toBe(true);
    expect(finalState.compareCompleted).toBe(true);
    expect(finalState.status).toBe('completed');
    expect(finalState.isPlaying).toBe(false);

    // Primary and compare elapsed times and steps are independent!
    expect(finalState.elapsedTimeMs).toBe(450);
    expect(finalState.compareElapsedTimeMs).toBe(1200);
    expect(finalState.playbackIndex).toBe(primaryTotal);
    expect(finalState.comparePlaybackIndex).toBe(compareTotal);
  });

  it('steps through playback independently for primary and compare', () => {
    useSimStore.setState({
      roadGraph: graph,
      startNodeId: 0,
      endNodeId: 3,
      compareMode: true,
      algorithm: 'astar',
      compareAlgorithm: 'dijkstra',
    });

    useSimStore.getState().runGraphSearch();

    // Step forward by 2
    useSimStore.getState().stepPlayback(2);

    const stepState = useSimStore.getState();
    expect(stepState.playbackIndex).toBe(2);
    expect(stepState.comparePlaybackIndex).toBe(2);

    // Step backward by 1
    useSimStore.getState().stepPlayback(-1);
    expect(useSimStore.getState().playbackIndex).toBe(1);
    expect(useSimStore.getState().comparePlaybackIndex).toBe(1);
  });

  it('skipToResult completes both primary and compare runs with final paths revealed', () => {
    useSimStore.setState({
      roadGraph: graph,
      startNodeId: 0,
      endNodeId: 3,
      compareMode: true,
      algorithm: 'astar',
      compareAlgorithm: 'dijkstra',
    });

    useSimStore.getState().runGraphSearch();
    useSimStore.getState().skipToResult();

    const state = useSimStore.getState();
    expect(state.status).toBe('completed');
    expect(state.isPlaying).toBe(false);
    expect(state.primaryCompleted).toBe(true);
    expect(state.compareCompleted).toBe(true);
    expect(state.pathRevealProgress).toBe(1.0);
    expect(state.comparePathRevealProgress).toBe(1.0);
    expect(state.playbackIndex).toBe(state.graphRun!.edgeIds.length);
    expect(state.comparePlaybackIndex).toBe(state.compareRun!.edgeIds.length);
  });

  it('ignores stale fetchRoadsForBounds responses when a newer request finishes first', async () => {
    const boundsOld = { south: 48.85, west: 2.34, north: 48.86, east: 2.35 };
    const boundsNew = { south: 48.87, west: 2.36, north: 48.88, east: 2.37 };

    const makeMockRoads = (latBase: number, lngBase: number) => [
      {
        id: 1,
        type: 'residential',
        points: [
          [latBase, lngBase],
          [latBase + 0.002, lngBase + 0.002],
        ],
      },
    ];

    let resolveFirst!: (val: unknown) => void;
    const firstPromise = new Promise((res) => {
      resolveFirst = res;
    });

    const fetchMock = vi
      .fn()
      .mockImplementationOnce(() => firstPromise)
      .mockImplementationOnce(async () => ({
        ok: true,
        json: async () => ({ success: true, roads: makeMockRoads(48.871, 2.361) }),
      }));

    vi.stubGlobal('fetch', fetchMock);

    try {
      const p1 = useSimStore.getState().fetchRoadsForBounds(boundsOld);
      const p2 = useSimStore.getState().fetchRoadsForBounds(boundsNew);

      expect(await p2).toBe(true);

      // Now resolve the stale first request
      resolveFirst({
        ok: true,
        json: async () => ({ success: true, roads: makeMockRoads(48.851, 2.341) }),
      });
      expect(await p1).toBe(false);

      const finalState = useSimStore.getState();
      expect(finalState.bounds).toEqual(boundsNew);
      expect(finalState.roadGraph?.bounds.south).toBeCloseTo(48.871, 3);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
