import { describe, it, expect } from 'vitest';
import { rasterizeRoadsToGrid, RoadWay, gridToLatLng } from '@/lib/data/rasterize';
import { snapToNearestRoad } from '@/lib/data/snapping';
import { runAlgorithm } from '@/lib/algorithms';
import { GridData } from '@/lib/algorithms/types';

describe('End-to-End Map Pathfinding', () => {
  const bounds = {
    south: 48.850,
    north: 48.860,
    west: 2.340,
    east: 2.355,
  };

  // Connected grid of roads
  const roads: RoadWay[] = [
    {
      id: 1,
      type: 'primary',
      points: [
        [48.852, 2.342],
        [48.858, 2.342],
      ], // North-south street
    },
    {
      id: 2,
      type: 'primary',
      points: [
        [48.858, 2.342],
        [48.858, 2.352],
      ], // East-west connecting street
    },
    {
      id: 3,
      type: 'secondary',
      points: [
        [48.858, 2.352],
        [48.852, 2.352],
      ], // Parallel street
    },
  ];

  it('rasterizes, snaps waypoints, and finds real path', () => {
    const gridData = rasterizeRoadsToGrid(roads, bounds, 80, 1);
    expect(gridData.roadCellCount).toBeGreaterThan(0);

    // Place start near (48.852, 2.342)
    const startSnap = snapToNearestRoad({ lat: 48.852, lng: 2.342 }, gridData);
    expect(startSnap).not.toBeNull();

    // Place target near (48.852, 2.352)
    const endSnap = snapToNearestRoad({ lat: 48.852, lng: 2.352 }, gridData);
    expect(endSnap).not.toBeNull();

    if (!startSnap || !endSnap) return;

    const grid: GridData = {
      width: gridData.width,
      height: gridData.height,
      cells: gridData.matrix,
    };

    const result = runAlgorithm('astar', grid, startSnap.point, endSnap.point, {
      allowDiagonal: true,
      heuristic: 'euclidean',
    });

    expect(result.found).toBe(true);
    expect(result.steps.length).toBeGreaterThan(0);
    expect(result.path.length).toBeGreaterThan(0);

    // Verify converting path back to lat/lng coordinates
    const latLngs = result.path.map((pt) =>
      gridToLatLng(pt.x, pt.y, bounds, gridData.width, gridData.height)
    );
    expect(latLngs.length).toBe(result.path.length);
    expect(latLngs[0].lat).toBeCloseTo(48.852, 2);
  });
});
