import { describe, it, expect } from 'vitest';
import { buildRoadGraph, getRoadSpeedMs } from '../src/lib/data/buildGraph';
import { SpatialIndex } from '../src/lib/data/graphSnapping';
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

  it('filters to largest connected component', () => {
    const roads: RoadWay[] = [
      // Component A (larger): 3 connected nodes
      {
        id: 1,
        type: 'residential',
        points: [
          [48.85, 2.35],
          [48.86, 2.36],
          [48.87, 2.37],
        ],
      },
      // Component B (smaller): 2 isolated nodes
      {
        id: 2,
        type: 'residential',
        points: [
          [49.00, 3.00],
          [49.01, 3.01],
        ],
      },
    ];

    const graph = buildRoadGraph(roads);
    // Only Component A should be kept
    expect(graph.nodeCount).toBe(2); // (48.85, 2.35) and (48.87, 2.37), intermediate (48.86, 2.36)
    // Bounds should reflect Component A only
    expect(graph.bounds.south).toBeCloseTo(48.85, 2);
    expect(graph.bounds.north).toBeCloseTo(48.87, 2);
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
  });
});
