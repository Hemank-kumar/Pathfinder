import { MapBounds, RoadWay } from '@/domain/types';
import { bresenhamLine } from '@/lib/utils/bresenham';
import { computeBBoxDimensionsMeters } from './geo';

export type { RoadWay };

export interface GridMatrixData {
  width: number;
  height: number;
  matrix: Uint8Array; // 0 = walkable road, 1 = non-walkable wall
  bounds: MapBounds;
  cellSizeMeters: number;
  roadCellCount: number;
  componentCount?: number;
  lccSize?: number;
  walkablePercentage?: number;
}

/**
 * Projects a lat/lng coordinate to grid coordinates (x, y).
 */
export function latLngToGrid(
  lat: number,
  lng: number,
  bounds: MapBounds,
  width: number,
  height: number
): { x: number; y: number } {
  const normX = (lng - bounds.west) / (bounds.east - bounds.west);
  const normY = (bounds.north - lat) / (bounds.north - bounds.south);

  const x = Math.max(0, Math.min(width - 1, Math.round(normX * (width - 1))));
  const y = Math.max(0, Math.min(height - 1, Math.round(normY * (height - 1))));

  return { x, y };
}

/**
 * Converts a grid coordinate (x, y) back to geographic lat/lng.
 */
export function gridToLatLng(
  x: number,
  y: number,
  bounds: MapBounds,
  width: number,
  height: number
): { lat: number; lng: number } {
  const normX = width > 1 ? x / (width - 1) : 0.5;
  const normY = height > 1 ? y / (height - 1) : 0.5;

  const lng = bounds.west + normX * (bounds.east - bounds.west);
  const lat = bounds.north - normY * (bounds.north - bounds.south);

  return { lat, lng };
}

/**
 * Rasterizes road polylines onto an aspect-ratio-corrected 2D grid matrix.
 * Walkable roads = 0, walls/buildings = 1. Preserves all connected components.
 */
export function rasterizeRoadsToGrid(
  roads: RoadWay[],
  bounds: MapBounds,
  targetResolution: number = 120,
  roadThickness: number = 1
): GridMatrixData {
  const { widthMeters, heightMeters } = computeBBoxDimensionsMeters(bounds);

  const aspectRatio = widthMeters / Math.max(1, heightMeters);

  let width: number;
  let height: number;

  if (aspectRatio >= 1) {
    width = Math.min(200, Math.max(40, targetResolution));
    height = Math.min(200, Math.max(40, Math.round(width / aspectRatio)));
  } else {
    height = Math.min(200, Math.max(40, targetResolution));
    width = Math.min(200, Math.max(40, Math.round(height * aspectRatio)));
  }

  const cellSizeMeters = (widthMeters / width + heightMeters / height) / 2;

  const totalCells = width * height;
  const matrix = new Uint8Array(totalCells);
  matrix.fill(1);

  const markCell = (gx: number, gy: number) => {
    for (let dy = -roadThickness; dy <= roadThickness; dy++) {
      for (let dx = -roadThickness; dx <= roadThickness; dx++) {
        const nx = gx + dx;
        const ny = gy + dy;
        if (nx >= 0 && nx < width && ny >= 0 && ny < height) {
          matrix[ny * width + nx] = 0;
        }
      }
    }
  };

  for (const road of roads) {
    if (!road.points || road.points.length < 2) continue;

    for (let i = 0; i < road.points.length - 1; i++) {
      const p0 = road.points[i];
      const p1 = road.points[i + 1];

      const g0 = latLngToGrid(p0[0], p0[1], bounds, width, height);
      const g1 = latLngToGrid(p1[0], p1[1], bounds, width, height);

      bresenhamLine(g0.x, g0.y, g1.x, g1.y, (x, y) => {
        markCell(x, y);
      });
    }
  }

  // Connected component labeling (8-connected) preserving all valid road components
  const labels = new Int32Array(totalCells);
  let nextLabel = 1;
  const componentSizes = new Map<number, number>();
  let totalWalkableCount = 0;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      if (matrix[idx] === 0) {
        totalWalkableCount++;
        if (labels[idx] === 0) {
          const currentLabel = nextLabel++;
          let size = 0;
          const queue: number[] = [idx];
          labels[idx] = currentLabel;

          let head = 0;
          while (head < queue.length) {
            const curr = queue[head++];
            size++;
            const cx = curr % width;
            const cy = Math.floor(curr / width);

            for (let dy = -1; dy <= 1; dy++) {
              for (let dx = -1; dx <= 1; dx++) {
                if (dx === 0 && dy === 0) continue;
                const nx = cx + dx;
                const ny = cy + dy;
                if (nx >= 0 && nx < width && ny >= 0 && ny < height) {
                  const nIdx = ny * width + nx;
                  if (matrix[nIdx] === 0 && labels[nIdx] === 0) {
                    labels[nIdx] = currentLabel;
                    queue.push(nIdx);
                  }
                }
              }
            }
          }
          componentSizes.set(currentLabel, size);
        }
      }
    }
  }

  let maxComponentSize = 0;
  for (const size of componentSizes.values()) {
    if (size > maxComponentSize) {
      maxComponentSize = size;
    }
  }

  const componentCount = componentSizes.size;
  const walkablePercentage = (totalWalkableCount / totalCells) * 100;

  return {
    width,
    height,
    matrix,
    bounds,
    cellSizeMeters,
    roadCellCount: totalWalkableCount,
    componentCount,
    lccSize: maxComponentSize,
    walkablePercentage,
  };
}
