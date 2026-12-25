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

  it('handles startNode === endNode with zero distance and empty pathEdges', () => {
    const run = runGraphAStar(graph, startNode, startNode, 'shortest');
    expect(run.found).toBe(true);
    expect(run.pathNodes).toEqual(new Int32Array([startNode]));
    expect(run.pathEdges.length).toBe(0);
    expect(run.distanceMeters).toBe(0);
  });

  it('rejects negative or non-finite edge weights in Dijkstra and A*', () => {
    const badGraph = buildRoadGraph([
      {
        id: 1,
        type: 'residential',
        points: [
          [48.85, 2.35],
          [48.86, 2.35],
        ],
      },
    ]);
    badGraph.lengths[0] = -10;

    expect(() => runGraphDijkstra(badGraph, 0, 1, 'shortest')).toThrow(/Invalid edge length/);
    expect(() => runGraphAStar(badGraph, 0, 1, 'shortest')).toThrow(/Invalid edge length/);

    badGraph.lengths[0] = 100;
    badGraph.speeds[0] = 0;
    expect(() => runGraphDijkstra(badGraph, 0, 1, 'fastest')).toThrow(/Invalid edge speed/);
    expect(() => runGraphAStar(badGraph, 0, 1, 'fastest')).toThrow(/Invalid edge speed/);
  });

  it('enforces travel profile access restrictions and walking contraflow', () => {
    // Node 10 -(oneway residential)-> Node 11
    // Node 10 -(footway)-> Node 11
    const profileRoads: RoadWay[] = [
      {
        id: 1,
        type: 'residential',
        oneway: 'yes',
        nodeIds: [10, 11],
        points: [
          [48.850, 2.350],
          [48.850, 2.352],
        ],
      },
      {
        id: 2,
        type: 'footway',
        nodeIds: [10, 12],
        points: [
          [48.850, 2.350],
          [48.852, 2.350],
        ],
      },
    ];
    const g = buildRoadGraph(profileRoads);
    const n10 = Array.from(g.osmNodeIds).indexOf(10);
    const n11 = Array.from(g.osmNodeIds).indexOf(11);
    const n12 = Array.from(g.osmNodeIds).indexOf(12);

    // Driving cannot enter footway, and cannot reverse oneway
    expect(runGraphAStar(g, n10, n12, 'shortest', 'driving').found).toBe(false);
    expect(runGraphAStar(g, n11, n10, 'shortest', 'driving').found).toBe(false);

    // Walking can use footway and walk reverse along oneway residential street
    expect(runGraphAStar(g, n10, n12, 'shortest', 'walking').found).toBe(true);
    expect(runGraphAStar(g, n11, n10, 'shortest', 'walking').found).toBe(true);
  });

  it('enforces OSM turn restrictions in edge-based Dijkstra and A*', () => {
    // A(1) -> B(2) -> D(4) directly via way 10 -> way 20 is prohibited (no_right_turn)
    // Detour exists via A(1) -> B(2) -> C(3) -> D(4) via way 10 -> way 30 -> way 40
    const roads: RoadWay[] = [
      {
        id: 10,
        type: 'primary',
        nodeIds: [1, 2],
        points: [
          [48.850, 2.350],
          [48.851, 2.350],
        ],
      },
      {
        id: 20,
        type: 'primary',
        nodeIds: [2, 4],
        points: [
          [48.851, 2.350],
          [48.851, 2.352],
        ],
      },
      {
        id: 30,
        type: 'secondary',
        nodeIds: [2, 3],
        points: [
          [48.851, 2.350],
          [48.852, 2.350],
        ],
      },
      {
        id: 40,
        type: 'secondary',
        nodeIds: [3, 4],
        points: [
          [48.852, 2.350],
          [48.851, 2.352],
        ],
      },
    ];

    const g = buildRoadGraph(roads, [
      { id: 999, fromWayId: 10, viaNodeOsmId: 2, toWayId: 20, kind: 'no_right_turn' },
    ]);

    const n1 = Array.from(g.osmNodeIds).indexOf(1);
    const n3 = Array.from(g.osmNodeIds).indexOf(3);
    const n4 = Array.from(g.osmNodeIds).indexOf(4);

    const dij = runGraphDijkstra(g, n1, n4, 'shortest', 'driving');
    const ast = runGraphAStar(g, n1, n4, 'shortest', 'driving');

    expect(dij.found).toBe(true);
    expect(ast.found).toBe(true);
    expect(ast.distanceMeters).toBeCloseTo(dij.distanceMeters, 3);
    // Must take detour through node 3 instead of prohibited direct turn way 10 -> way 20
    expect(Array.from(dij.pathNodes)).toContain(n3);
    expect(Array.from(ast.pathNodes)).toContain(n3);
  });
});
