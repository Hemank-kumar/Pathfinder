import { Point } from '@/lib/algorithms/types';

const SQRT_2 = Math.SQRT2; // ~1.4142135623730951
const SQRT_2_MINUS_1 = SQRT_2 - 1; // ~0.4142135623730951

/**
 * Manhattan distance heuristic (admissible for orthogonal 4-directional movement).
 */
export function manhattan(p1: Point, p2: Point): number {
  return Math.abs(p1.x - p2.x) + Math.abs(p1.y - p2.y);
}

/**
 * Euclidean straight-line distance heuristic.
 * Always admissible across any movement type.
 */
export function euclidean(p1: Point, p2: Point): number {
  const dx = p1.x - p2.x;
  const dy = p1.y - p2.y;
  return Math.sqrt(dx * dx + dy * dy);
}

/**
 * Octile distance heuristic (admissible and optimal for 8-directional movement with diagonal cost √2).
 * Formulated as: max(dx, dy) + (√2 - 1) * min(dx, dy).
 */
export function octile(p1: Point, p2: Point): number {
  const dx = Math.abs(p1.x - p2.x);
  const dy = Math.abs(p1.y - p2.y);
  return dx > dy
    ? dx + SQRT_2_MINUS_1 * dy
    : dy + SQRT_2_MINUS_1 * dx;
}

/**
 * Haversine formula to compute geodesic distance between two lat/lng points in meters.
 */
export function haversine(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371000; // Earth's mean radius in meters
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLon = (lon2 - lon1) * toRad;
  const rLat1 = lat1 * toRad;
  const rLat2 = lat2 * toRad;

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(rLat1) * Math.cos(rLat2) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  return R * c;
}

/**
 * Select appropriate heuristic based on option and diagonal movement setting.
 */
export function getHeuristic(
  name?: 'manhattan' | 'euclidean' | 'octile',
  allowDiagonal = true
): (p1: Point, p2: Point) => number {
  if (name === 'euclidean') return euclidean;
  if (name === 'manhattan') return manhattan;
  if (name === 'octile') return octile;

  // Defaults: octile for 8-direction, manhattan for 4-direction
  return allowDiagonal ? octile : manhattan;
}
