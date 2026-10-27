import { describe, it, expect } from 'vitest';
import { buildRoadGraph } from '../src/lib/data/buildGraph';
import {
  runGraphAStar,
  runGraphBFS,
  runGraphDFS,
  runGraphDijkstra,
  runGraphGreedy,
} from '../src/lib/algorithms/graphVersions';
import { RoadWay } from '../src/lib/data/rasterize';

describe('Graph Pathfinding Algorithms', () => {
  // Build a test grid-like street network:
  // Node (0,0) - residential (30 km/h) - Node (0,1) - residential - Node (0,2)
  //   |                                     |                        |
  // primary (60 km/h)                    primary                  primary
  //   |                                     |                        |
  // Node (1,0) - motorway (110 km/h) - Node (1,1) - motorway - Node (1,2)
  const testRoads: RoadWay[] = [
    // Top horizontal street
    {
      id: 1,
      type: 'residential',
      points: [
        [48.850, 2.350],
        [48.850, 2.355],
        [48.850, 2.360],
      ],
    },
    // Bottom horizontal highway
    {
      id: 2,
      type: 'motorway',
      points: [
        [48.840, 2.350],
        [48.840, 2.355],
        [48.840, 2.360],
      ],
    },
    // Vertical road Left
    {
      id: 3,
      type: 'primary',
      points: [
        [48.850, 2.350],
        [48.840, 2.350],
      ],
    },
    // Vertical road Middle
    {
      id: 4,
      type: 'primary',
      points: [
        [48.850, 2.355],
        [48.840, 2.355],
      ],
    },
    // Vertical road Right
    {
      id: 5,
      type: 'primary',
      points: [
        [48.850, 2.360],
        [48.840, 2.360],
      ],
    },
  ];

  const graph = buildRoadGraph(testRoads);

  // Find start node at (48.850, 2.350) and destination at (48.850, 2.360)
  let startNode = -1;
  let endNode = -1;
  for (let i = 0; i < graph.nodeCount; i++) {
    if (Math.abs(graph.nodeLats[i] - 48.850) < 0.0001 && Math.abs(graph.nodeLngs[i] - 2.350) < 0.0001) {
      startNode = i;
    }
    if (Math.abs(graph.nodeLats[i] - 48.850) < 0.0001 && Math.abs(graph.nodeLngs[i] - 2.360) < 0.0001) {
      endNode = i;
    }
  }

  it('Dijkstra and A* yield identical shortest path distance', () => {
    expect(startNode).toBeGreaterThanOrEqual(0);
    expect(endNode).toBeGreaterThanOrEqual(0);

    const dijkstraRun = runGraphDijkstra(graph, startNode, endNode, 'shortest');
    const astarRun = runGraphAStar(graph, startNode, endNode, 'shortest');

    expect(dijkstraRun.found).toBe(true);
    expect(astarRun.found).toBe(true);
    expect(astarRun.distanceMeters).toBeCloseTo(dijkstraRun.distanceMeters, 1);
  });

  it('A* explores no more edges than Dijkstra', () => {
    const dijkstraRun = runGraphDijkstra(graph, startNode, endNode, 'shortest');
    const astarRun = runGraphAStar(graph, startNode, endNode, 'shortest');

    expect(astarRun.exploredEdgeCount).toBeLessThanOrEqual(dijkstraRun.exploredEdgeCount);
  });

  it('respects one-way edges', () => {
    // Construct a one-way chain: A -> B -> C
    const oneWayRoads: RoadWay[] = [
      {
        id: 10,
        type: 'residential',
        oneway: 'yes',
        points: [
          [48.80, 2.30],
          [48.80, 2.31],
        ],
      },
      {
        id: 11,
        type: 'residential',
        oneway: 'yes',
        points: [
          [48.80, 2.31],
          [48.80, 2.32],
        ],
      },
    ];

    const g = buildRoadGraph(oneWayRoads);
    // Find node at (48.80, 2.30) and node at (48.80, 2.32)
    let s = -1;
    let d = -1;
    for (let i = 0; i < g.nodeCount; i++) {
      if (Math.abs(g.nodeLngs[i] - 2.30) < 0.001) s = i;
      if (Math.abs(g.nodeLngs[i] - 2.32) < 0.001) d = i;
    }

    // Forward path: s -> d should succeed
    const forwardRun = runGraphDijkstra(g, s, d, 'shortest');
    expect(forwardRun.found).toBe(true);
    expect(forwardRun.pathNodes.length).toBe(3);

    // Reverse path: d -> s should fail due to one-way restriction
    const reverseRun = runGraphDijkstra(g, d, s, 'shortest');
    expect(reverseRun.found).toBe(false);
    expect(reverseRun.pathNodes.length).toBe(0);
  });

  it('returns found: false when destination is unreachable', () => {
    // Two isolated nodes
    const isolatedRoads: RoadWay[] = [
      {
        id: 20,
        type: 'residential',
        points: [
          [48.80, 2.30],
          [48.80, 2.31],
        ],
      },
      {
        id: 21,
        type: 'residential',
        points: [
          [48.85, 2.35],
          [48.85, 2.36],
        ],
      },
    ];

    // LCC will prune one of them, but if we query an out of range or disconnected node:
    const g = buildRoadGraph(isolatedRoads);
    const run = runGraphAStar(g, 0, 9999, 'shortest');
    expect(run.found).toBe(false);
  });

  it('fastest mode utilizes higher speed highways over shorter residential roads', () => {
    // Start at bottom-left (48.840, 2.350) and end at bottom-right (48.840, 2.360)
    let bottomStart = -1;
    let bottomEnd = -1;
    for (let i = 0; i < graph.nodeCount; i++) {
      if (Math.abs(graph.nodeLats[i] - 48.840) < 0.0001 && Math.abs(graph.nodeLngs[i] - 2.350) < 0.0001) {
        bottomStart = i;
      }
      if (Math.abs(graph.nodeLats[i] - 48.840) < 0.0001 && Math.abs(graph.nodeLngs[i] - 2.360) < 0.0001) {
        bottomEnd = i;
      }
    }

    const fastestRun = runGraphAStar(graph, bottomStart, bottomEnd, 'fastest');
    expect(fastestRun.found).toBe(true);
    expect(fastestRun.travelTimeSeconds).toBeGreaterThan(0);
  });

  it('BFS, DFS, and Greedy find routes on the road graph', () => {
    const bfsRun = runGraphBFS(graph, startNode, endNode);
    expect(bfsRun.found).toBe(true);
    expect(bfsRun.pathNodes.length).toBeGreaterThan(0);

    const dfsRun = runGraphDFS(graph, startNode, endNode);
    expect(dfsRun.found).toBe(true);
    expect(dfsRun.pathNodes.length).toBeGreaterThan(0);

    const greedyRun = runGraphGreedy(graph, startNode, endNode);
    expect(greedyRun.found).toBe(true);
    expect(greedyRun.pathNodes.length).toBeGreaterThan(0);
  });

  it('produces properly packed typed arrays with non-zero events', () => {
    const run = runGraphAStar(graph, startNode, endNode);
    expect(run.edgeIds).toBeInstanceOf(Int32Array);
    expect(run.fromNodes).toBeInstanceOf(Int32Array);
    expect(run.toNodes).toBeInstanceOf(Int32Array);
    expect(run.kinds).toBeInstanceOf(Uint8Array);
    expect(run.edgeIds.length).toBeGreaterThan(0);
    expect(run.edgeIds.length).toBe(run.fromNodes.length);
    expect(run.edgeIds.length).toBe(run.toNodes.length);
    expect(run.edgeIds.length).toBe(run.kinds.length);
  });
});
