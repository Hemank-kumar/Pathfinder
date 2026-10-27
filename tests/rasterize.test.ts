import { describe, it, expect } from 'vitest';
import { bresenhamLine } from '@/lib/utils/bresenham';
import { computeBBoxDimensionsMeters, haversineDistanceMeters } from '@/lib/data/geo';
import { rasterizeRoadsToGrid, RoadWay } from '@/lib/data/rasterize';
import { snapToNearestRoad } from '@/lib/data/snapping';

describe('Bresenham Line Algorithm', () => {
  it('plots horizontal lines correctly', () => {
    const points: [number, number][] = [];
    bresenhamLine(0, 0, 4, 0, (x, y) => points.push([x, y]));
    expect(points).toEqual([
      [0, 0],
      [1, 0],
      [2, 0],
      [3, 0],
      [4, 0],
    ]);
  });

  it('plots diagonal lines correctly', () => {
    const points: [number, number][] = [];
    bresenhamLine(0, 0, 3, 3, (x, y) => points.push([x, y]));
    expect(points).toEqual([
      [0, 0],
      [1, 1],
      [2, 2],
      [3, 3],
    ]);
  });
});

describe('Geospatial Utils', () => {
  it('computes accurate haversine distance between Paris landmarks', () => {
    // Eiffel Tower to Arc de Triomphe (~1.6 km)
    const dist = haversineDistanceMeters(48.8584, 2.2945, 48.8738, 2.295);
    expect(dist).toBeGreaterThan(1500);
    expect(dist).toBeLessThan(1800);
  });

  it('computes bounding box dimensions', () => {
    const bounds = {
      south: 48.85,
      north: 48.86,
      west: 2.34,
      east: 2.35,
    };
    const { widthMeters, heightMeters, areaKm2 } = computeBBoxDimensionsMeters(bounds);
    expect(widthMeters).toBeGreaterThan(500);
    expect(heightMeters).toBeGreaterThan(1000);
    expect(areaKm2).toBeGreaterThan(0.5);
  });
});

describe('Road Rasterizer and Snapping', () => {
  const bounds = {
    south: 48.85,
    north: 48.86,
    west: 2.34,
    east: 2.36,
  };

  const sampleRoads: RoadWay[] = [
    {
      id: 1,
      type: 'primary',
      points: [
        [48.855, 2.34],
        [48.855, 2.36],
      ], // Horizontal road across middle
    },
    {
      id: 2,
      type: 'secondary',
      points: [
        [48.85, 2.35],
        [48.86, 2.35],
      ], // Vertical road crossing it
    },
  ];

  it('rasterizes roads into walkable cells on grid', () => {
    const grid = rasterizeRoadsToGrid(sampleRoads, bounds, 60, 1);
    expect(grid.width).toBeGreaterThan(30);
    expect(grid.height).toBeGreaterThan(30);
    expect(grid.roadCellCount).toBeGreaterThan(0);

    // Corners should be non-walkable walls (1)
    expect(grid.matrix[0]).toBe(1);

    // Center cell should be walkable road (0)
    const midX = Math.floor(grid.width / 2);
    const midY = Math.floor(grid.height / 2);
    expect(grid.matrix[midY * grid.width + midX]).toBe(0);
  });

  it('snaps off-road coordinates to nearest road cell', () => {
    const grid = rasterizeRoadsToGrid(sampleRoads, bounds, 60, 1);
    // Point slightly offset from center
    const offRoadCoord = { lat: 48.858, lng: 2.352 };
    const snapped = snapToNearestRoad(offRoadCoord, grid, 20);

    expect(snapped).not.toBeNull();
    if (snapped) {
      expect(snapped.distanceCells).toBeGreaterThanOrEqual(0);
      const idx = snapped.point.y * grid.width + snapped.point.x;
      expect(grid.matrix[idx]).toBe(0); // Snapped to a walkable road cell
    }
  });
});
