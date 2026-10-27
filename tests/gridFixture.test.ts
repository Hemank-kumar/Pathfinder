import { describe, it, expect } from 'vitest';
import { latLngToGrid, gridToLatLng, rasterizeRoadsToGrid, RoadWay } from '@/lib/data/rasterize';
import { snapToNearestRoad } from '@/lib/data/snapping';
import { runAlgorithm } from '@/lib/algorithms';
import { bresenhamLine } from '@/lib/utils/bresenham';

describe('Grid Diagnostic and Fixture Tests (Part B)', () => {
  const bounds = {
    south: 48.85,
    north: 48.86,
    west: 2.34,
    east: 2.36,
  };

  it('correctly maps lat/lng with y-axis inversion and round-trips coordinates', () => {
    const width = 100;
    const height = 100;

    // North (top) maps to y = 0
    const northPt = latLngToGrid(bounds.north, bounds.west, bounds, width, height);
    expect(northPt.y).toBe(0);
    expect(northPt.x).toBe(0);

    // South (bottom) maps to y = 99
    const southPt = latLngToGrid(bounds.south, bounds.east, bounds, width, height);
    expect(southPt.y).toBe(height - 1);
    expect(southPt.x).toBe(width - 1);

    // Round-trip check on center
    const centerLat = 48.855;
    const centerLng = 2.35;
    const gridCenter = latLngToGrid(centerLat, centerLng, bounds, width, height);
    const roundTrip = gridToLatLng(gridCenter.x, gridCenter.y, bounds, width, height);

    expect(roundTrip.lat).toBeCloseTo(centerLat, 3);
    expect(roundTrip.lng).toBeCloseTo(centerLng, 3);
  });

  it('guarantees Bresenham plots continuous connectivity with no 8-way gaps for various angles', () => {
    const angles = [0, 30, 45, 60, 90, 135, 180, 240, 315];
    const r = 20;
    const cx = 25;
    const cy = 25;

    for (const deg of angles) {
      const rad = (deg * Math.PI) / 180;
      const x1 = Math.round(cx + r * Math.cos(rad));
      const y1 = Math.round(cy + r * Math.sin(rad));

      const points: [number, number][] = [];
      bresenhamLine(cx, cy, x1, y1, (x, y) => points.push([x, y]));

      expect(points.length).toBeGreaterThan(0);

      // Verify each consecutive point is an 8-way neighbor (no gaps)
      for (let i = 0; i < points.length - 1; i++) {
        const [x_a, y_a] = points[i];
        const [x_b, y_b] = points[i + 1];
        const dx = Math.abs(x_b - x_a);
        const dy = Math.abs(y_b - y_a);
        expect(Math.max(dx, dy)).toBeLessThanOrEqual(1);
        expect(dx + dy).toBeGreaterThan(0);
      }
    }
  });

  it('offline fixture test: rasterizes road network, snaps waypoints to LCC, and finds valid path', () => {
    // Synthetic grid road network: an "H" shape of roads
    const fixtureRoads: RoadWay[] = [
      // Left vertical street
      {
        id: 1,
        type: 'primary',
        points: [
          [48.851, 2.345],
          [48.859, 2.345],
        ],
      },
      // Right vertical street
      {
        id: 2,
        type: 'primary',
        points: [
          [48.851, 2.355],
          [48.859, 2.355],
        ],
      },
      // Horizontal cross street connecting left and right
      {
        id: 3,
        type: 'secondary',
        points: [
          [48.855, 2.345],
          [48.855, 2.355],
        ],
      },
      // Isolated disconnected cul-de-sac in the corner
      {
        id: 4,
        type: 'service',
        points: [
          [48.8502, 2.3402],
          [48.8504, 2.3404],
        ],
      },
    ];

    const grid = rasterizeRoadsToGrid(fixtureRoads, bounds, 80, 1);
    expect(grid.roadCellCount).toBeGreaterThan(0);
    expect(grid.walkablePercentage).toBeGreaterThan(0.5);

    // Snap start to bottom-left of the H
    const startSnap = snapToNearestRoad({ lat: 48.8515, lng: 2.3452 }, grid, 20);
    expect(startSnap).not.toBeNull();

    // Snap destination to top-right of the H
    const endSnap = snapToNearestRoad({ lat: 48.8585, lng: 2.3548 }, grid, 20);
    expect(endSnap).not.toBeNull();

    // Run A* algorithm
    const result = runAlgorithm(
      'astar',
      { width: grid.width, height: grid.height, cells: grid.matrix },
      startSnap!.point,
      endSnap!.point,
      { allowDiagonal: true, heuristic: 'octile' }
    );

    expect(result.found).toBe(true);
    expect(result.path.length).toBeGreaterThan(5);

    // Verify all path points are walkable
    for (const pt of result.path) {
      expect(grid.matrix[pt.y * grid.width + pt.x]).toBe(0);
    }

    // Verify path starts at startSnap and ends at endSnap
    expect(result.path[0]).toEqual(startSnap!.point);
    expect(result.path[result.path.length - 1]).toEqual(endSnap!.point);
  });
});
