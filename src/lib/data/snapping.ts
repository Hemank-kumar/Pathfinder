import { Point } from '@/lib/algorithms/types';
import { LatLng } from '@/store/useSimStore';
import { GridMatrixData, latLngToGrid, gridToLatLng } from './rasterize';

export interface SnappedWaypoint {
  point: Point;
  coord: LatLng;
  distanceCells: number;
}

/**
 * Snaps a geographic coordinate to the nearest walkable road cell (matrix[i] === 0)
 * using a radial BFS search outward from the clicked position.
 */
export function snapToNearestRoad(
  coord: LatLng,
  grid: GridMatrixData,
  maxSearchRadius: number = 30
): SnappedWaypoint | null {
  const { width, height, matrix, bounds } = grid;
  const initial = latLngToGrid(coord.lat, coord.lng, bounds, width, height);

  // If already directly on a road cell
  const initialIdx = initial.y * width + initial.x;
  if (matrix[initialIdx] === 0) {
    const snappedCoord = gridToLatLng(initial.x, initial.y, bounds, width, height);
    return {
      point: initial,
      coord: snappedCoord,
      distanceCells: 0,
    };
  }

  // Radial search outward in concentric squares
  let bestDist = Infinity;
  let bestPt: Point | null = null;

  for (let r = 1; r <= maxSearchRadius; r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        // Only check boundary of the square ring
        if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;

        const nx = initial.x + dx;
        const ny = initial.y + dy;

        if (nx >= 0 && nx < width && ny >= 0 && ny < height) {
          if (matrix[ny * width + nx] === 0) {
            const dist = Math.hypot(dx, dy);
            if (dist < bestDist) {
              bestDist = dist;
              bestPt = { x: nx, y: ny };
            }
          }
        }
      }
    }
    if (bestPt) break;
  }

  if (!bestPt) return null;

  const validPt: Point = bestPt;
  const snappedCoord = gridToLatLng(validPt.x, validPt.y, bounds, width, height);
  return {
    point: validPt,
    coord: snappedCoord,
    distanceCells: bestDist,
  };
}
