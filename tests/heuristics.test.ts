import { describe, it, expect } from 'vitest';
import { manhattan, euclidean, octile, haversine, getHeuristic } from '@/lib/utils/heuristics';

describe('Heuristics', () => {
  const p1 = { x: 0, y: 0 };
  const p2 = { x: 3, y: 4 };

  it('calculates Manhattan distance correctly', () => {
    expect(manhattan(p1, p2)).toBe(7);
    expect(manhattan(p1, p1)).toBe(0);
  });

  it('calculates Euclidean distance correctly', () => {
    expect(euclidean(p1, p2)).toBe(5);
    expect(euclidean(p1, p1)).toBe(0);
  });

  it('calculates Octile distance correctly for 8-dir movement', () => {
    // For dx=3, dy=4: max is 4, min is 3. Octile = 4 + (√2 - 1) * 3 ≈ 5.2426
    const oct = octile(p1, p2);
    expect(oct).toBeCloseTo(4 + (Math.SQRT2 - 1) * 3, 4);

    // Octile must be <= Manhattan for admissibility
    expect(oct).toBeLessThanOrEqual(manhattan(p1, p2));
    // Octile must be >= Euclidean
    expect(oct).toBeGreaterThanOrEqual(euclidean(p1, p2));
  });

  it('calculates Haversine distance in meters', () => {
    // Paris (48.8566, 2.3522) to London (51.5074, -0.1278) ≈ 343 km
    const dist = haversine(48.8566, 2.3522, 51.5074, -0.1278);
    expect(dist / 1000).toBeGreaterThan(330);
    expect(dist / 1000).toBeLessThan(355);
  });

  it('selects correct heuristic matching diagonal setting', () => {
    expect(getHeuristic('euclidean', true)).toBe(euclidean);
    expect(getHeuristic('manhattan', false)).toBe(manhattan);
    expect(getHeuristic(undefined, true)).toBe(octile);
    expect(getHeuristic(undefined, false)).toBe(manhattan);
  });
});
