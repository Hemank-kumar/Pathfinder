import { describe, it, expect } from 'vitest';
import {
  areNodesReachableUndirected,
  buildRoadGraph,
  getRoadSpeedMs,
} from '../src/lib/data/buildGraph';
import { SpatialIndex, inspectEdge, inspectNode } from '../src/lib/data/graphSnapping';
import { RoadWay } from '../src/lib/data/rasterize';

describe('buildRoadGraph', () => {
  it('creates empty graph when given empty array', () => {
    const empty = buildRoadGraph([]);
    expect(empty.nodeCount).toBe(0);
    expect(empty.edgeCount).toBe(0);
    expect(empty.offsets.length).toBe(1);
  });

  it('correctly identifies intersections and keeps intermediate geometry', () => {
    // Way 1: (0,0) -> (0, 0.001) -> (0, 0.002) with 3 points, middle is intermediate
    // Way 2: (-0.001, 0.002) -> (0, 0.002) -> (0.001, 0.002), crosses Way 1 at (0, 0.002)
    const roads: RoadWay[] = [
      {
        id: 1,
        type: 'residential',
        points: [
          [48.8500, 2.3500],
          [48.8505, 2.3505], // intermediate curvature
          [48.8510, 2.3510], // intersection
        ],
      },
      {
        id: 2,
        type: 'primary',
        points: [
          [48.8510, 2.3500],
          [48.8510, 2.3510], // intersection
          [48.8510, 2.3520],
        ],
      },
    ];

    const graph = buildRoadGraph(roads);
    // Graph nodes should be: (48.8500, 2.3500), (48.8510, 2.3510), (48.8510, 2.3500), (48.8510, 2.3520) = 4 nodes
    // The intermediate point (48.8505, 2.3505) is NOT a node, but is in the edge geometry
    expect(graph.nodeCount).toBe(4);

    // Two-way roads: Way 1 has 1 segment (2 directed edges: forward & back)
    // Way 2 has 2 segments (4 directed edges: 2 forward & 2 back)
    // Total directed edges = 2 + 4 = 6
    expect(graph.edgeCount).toBe(6);

    // Verify intermediate geometry is preserved
    const hasCurvedGeom = graph.edgeGeometries.some((geom) => geom.length === 3);
    expect(hasCurvedGeom).toBe(true);

    // Verify CSR offsets
    expect(graph.offsets.length).toBe(graph.nodeCount + 1);
    expect(graph.offsets[graph.nodeCount]).toBe(graph.edgeCount);
  });

  it('handles oneway and reverse oneway correctly', () => {
    const roads: RoadWay[] = [
      {
        id: 1,
        type: 'secondary',
        oneway: 'yes',
        points: [
          [48.85, 2.35],
          [48.86, 2.36],
        ],
      },
      {
        id: 2,
        type: 'secondary',
        oneway: '-1',
        points: [
          [48.86, 2.36],
          [48.87, 2.37],
        ],
      },
      {
        id: 3,
        type: 'secondary',
        junction: 'roundabout',
        points: [
          [48.87, 2.37],
          [48.88, 2.38],
        ],
      },
    ];

    const graph = buildRoadGraph(roads);
    // All 3 roads are one-way, connected sequentially:
    // (48.85, 2.35) -> (48.86, 2.36) -> (48.87, 2.37)
    // For Road 2 (oneway -1): goes from (48.87, 2.37) -> (48.86, 2.36)
    // Each way produces exactly 1 directed edge!
    expect(graph.edgeCount).toBe(3);
  });

  it('preserves all disconnected components with component metadata and OSM IDs', () => {
    const roads: RoadWay[] = [
      // Component A: 2 terminal nodes
      {
        id: 1,
        type: 'residential',
        nodeIds: [1001, 1002, 1003],
        points: [
          [48.85, 2.35],
          [48.86, 2.36],
          [48.87, 2.37],
        ],
      },
      // Component B: disconnected 2 terminal nodes
      {
        id: 2,
        type: 'residential',
        nodeIds: [2001, 2002],
        points: [
          [49.0, 3.0],
          [49.01, 3.01],
        ],
      },
    ];

    const graph = buildRoadGraph(roads);
    expect(graph.nodeCount).toBe(4);
    expect(graph.componentCount).toBe(2);
    expect(graph.bounds.south).toBeCloseTo(48.85, 2);
    expect(graph.bounds.north).toBeCloseTo(49.01, 2);

    const nA = Array.from(graph.osmNodeIds).indexOf(1001);
    const nA2 = Array.from(graph.osmNodeIds).indexOf(1003);
    const nB = Array.from(graph.osmNodeIds).indexOf(2001);
    expect(nA).toBeGreaterThanOrEqual(0);
    expect(nB).toBeGreaterThanOrEqual(0);
    expect(areNodesReachableUndirected(graph, nA, nA2)).toBe(true);
    expect(areNodesReachableUndirected(graph, nA, nB)).toBe(false);

    const inspected = inspectNode(graph, nA);
    expect(inspected?.osmNodeId).toBe(1001);
    expect(inspectEdge(graph, 0)?.highwayType).toBe('residential');
  });

  it('assigns speeds correctly from highway tags and maxspeed tags', () => {
    const motorwaySpeed = getRoadSpeedMs('motorway');
    const residentialSpeed = getRoadSpeedMs('residential');
    const customSpeed = getRoadSpeedMs('residential', 80);

    expect(motorwaySpeed).toBeGreaterThan(residentialSpeed);
    expect(customSpeed).toBeCloseTo((80 * 1000) / 3600, 2);
  });
});

describe('SpatialIndex snapping', () => {
  it('snaps coordinates to closest graph node', () => {
    const roads: RoadWay[] = [
      {
        id: 1,
        type: 'residential',
        points: [
          [48.8500, 2.3500],
          [48.8520, 2.3520],
        ],
      },
    ];

    const graph = buildRoadGraph(roads);
    const index = new SpatialIndex(graph);

    // Query very close to node 0
    const snapClose = index.snap(48.85001, 2.35001);
    expect(snapClose).not.toBeNull();
    expect(snapClose!.distanceMeters).toBeLessThan(20);
    expect(snapClose!.isFar).toBe(false);

    // Query far away (>150m)
    const snapFar = index.snap(48.8600, 2.3600);
    expect(snapFar).not.toBeNull();
    expect(snapFar!.distanceMeters).toBeGreaterThan(150);
    expect(snapFar!.isFar).toBe(true);

    // Nearest-edge projection in the middle of the segment
    const edgeSnap = index.snapToEdge(48.8510, 2.3510);
    expect(edgeSnap).not.toBeNull();
    expect(edgeSnap!.distanceMeters).toBeLessThan(10);
    expect(edgeSnap!.fractionAlongEdge).toBeGreaterThan(0.2);
    expect(edgeSnap!.fractionAlongEdge).toBeLessThan(0.8);
  });
});
