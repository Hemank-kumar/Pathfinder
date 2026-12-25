import { describe, it, expect } from 'vitest';
import { dijkstra, astar, bfs, dfs, greedy } from '@/lib/algorithms';
import { GridData, Point } from '@/lib/algorithms/types';

// Helper to create empty or obstacle grids
function createTestGrid(
  width: number,
  height: number,
  walls: Point[] = [],
  weights?: number[]
): GridData {
  const size = width * height;
  const cells = new Uint8Array(size); // 0 = walkable

  for (const w of walls) {
    if (w.x >= 0 && w.x < width && w.y >= 0 && w.y < height) {
      cells[w.y * width + w.x] = 1;
    }
  }

  let floatWeights: Float32Array | undefined;
  if (weights) {
    floatWeights = new Float32Array(size);
    for (let i = 0; i < size; i++) {
      floatWeights[i] = weights[i] ?? 1.0;
    }
  }

  return { width, height, cells, weights: floatWeights };
}

describe('Pathfinding Algorithms Engine', () => {
  const start: Point = { x: 0, y: 0 };
  const end: Point = { x: 19, y: 19 };

  it('Dijkstra and A* return identical path length on unweighted grid (4-dir)', () => {
    const grid = createTestGrid(20, 20);
    const options = { allowDiagonal: false, heuristic: 'manhattan' as const };

    const resDijkstra = dijkstra(grid, start, end, options);
    const resAstar = astar(grid, start, end, options);

    expect(resDijkstra.found).toBe(true);
    expect(resAstar.found).toBe(true);
    expect(resAstar.pathLength).toBeCloseTo(resDijkstra.pathLength, 3);
    expect(resAstar.path.length).toBe(resDijkstra.path.length);
  });

  it('Dijkstra and A* return identical path length on diagonal 8-dir grid', () => {
    const grid = createTestGrid(20, 20);
    const options = { allowDiagonal: true, heuristic: 'octile' as const };

    const resDijkstra = dijkstra(grid, start, end, options);
    const resAstar = astar(grid, start, end, options);

    expect(resDijkstra.found).toBe(true);
    expect(resAstar.found).toBe(true);
    expect(resAstar.pathLength).toBeCloseTo(resDijkstra.pathLength, 3);
  });

  it('A* visits fewer or equal nodes than Dijkstra', () => {
    // Maze with a central wall obstacle
    const walls: Point[] = [];
    for (let y = 0; y < 15; y++) {
      walls.push({ x: 10, y });
    }

    const grid = createTestGrid(20, 20, walls);
    const options = { allowDiagonal: false, heuristic: 'manhattan' as const };

    const resDijkstra = dijkstra(grid, start, end, options);
    const resAstar = astar(grid, start, end, options);

    expect(resAstar.found).toBe(true);
    expect(resDijkstra.found).toBe(true);
    expect(resAstar.visitedCount).toBeLessThanOrEqual(resDijkstra.visitedCount);
  });

  it('BFS returns same optimal path length as Dijkstra on unweighted grid', () => {
    const grid = createTestGrid(20, 20);
    const options = { allowDiagonal: false };

    const resBfs = bfs(grid, start, end, options);
    const resDijkstra = dijkstra(grid, start, end, options);

    expect(resBfs.found).toBe(true);
    expect(resBfs.pathLength).toBeCloseTo(resDijkstra.pathLength, 3);
    expect(resBfs.path.length).toBe(resDijkstra.path.length);
  });

  it('handles weighted cells where Dijkstra and A* find the cheaper path around high cost', () => {
    // 5x5 grid where center row has high weight cost 50
    const width = 5;
    const height = 5;
    const weights: number[] = new Array(width * height).fill(1.0);

    // High cost across middle
    for (let x = 0; x < width; x++) {
      weights[2 * width + x] = 50.0;
    }

    const grid = createTestGrid(width, height, [], weights);
    const s: Point = { x: 0, y: 0 };
    const e: Point = { x: 4, y: 4 };
    const options = { allowDiagonal: false, heuristic: 'manhattan' as const };

    const resDijkstra = dijkstra(grid, s, e, options);
    const resAstar = astar(grid, s, e, options);

    expect(resDijkstra.found).toBe(true);
    expect(resAstar.found).toBe(true);
    expect(resAstar.pathLength).toBeCloseTo(resDijkstra.pathLength, 3);
  });

  it('handles completely blocked obstacle with found: false', () => {
    // Completely enclose target with walls
    const walls: Point[] = [
      { x: 18, y: 19 },
      { x: 19, y: 18 },
      { x: 18, y: 18 },
    ];
    const grid = createTestGrid(20, 20, walls);
    const options = { allowDiagonal: true };

    const resAstar = astar(grid, start, end, options);
    const resDijkstra = dijkstra(grid, start, end, options);
    const resBfs = bfs(grid, start, end, options);
    const resDfs = dfs(grid, start, end, options);
    const resGreedy = greedy(grid, start, end, options);

    expect(resAstar.found).toBe(false);
    expect(resAstar.path).toEqual([]);
    expect(resDijkstra.found).toBe(false);
    expect(resBfs.found).toBe(false);
    expect(resDfs.found).toBe(false);
    expect(resGreedy.found).toBe(false);
  });

  it('handles start equals end with found: true and length 0', () => {
    const grid = createTestGrid(10, 10);
    const options = { allowDiagonal: true };

    const res = astar(grid, start, start, options);
    expect(res.found).toBe(true);
    expect(res.path.length).toBe(1);
    expect(res.pathLength).toBe(0);
    expect(res.path[0]).toEqual(start);
  });

  it('handles invalid out of bounds or wall start/end gracefully', () => {
    const grid = createTestGrid(10, 10, [{ x: 0, y: 0 }]); // start is a wall
    const options = { allowDiagonal: true };

    const res = astar(grid, { x: 0, y: 0 }, { x: 9, y: 9 }, options);
    expect(res.found).toBe(false);
    expect(res.path).toEqual([]);

    const resOob = astar(grid, { x: -1, y: 0 }, { x: 15, y: 9 }, options);
    expect(resOob.found).toBe(false);
  });

  it('rejects fractional and non-finite endpoints', () => {
    const grid = createTestGrid(4, 4);
    const options = { allowDiagonal: false };

    expect(astar(grid, { x: 0.5, y: 0 }, { x: 3, y: 3 }, options).found).toBe(false);
    expect(astar(grid, { x: Number.NaN, y: 0 }, { x: 3, y: 3 }, options).found).toBe(false);
  });

  it('does not silently treat invalid weighted cells as normal-cost terrain', () => {
    const weights = new Array(9).fill(1);
    weights[1] = Number.NaN;
    const grid = createTestGrid(3, 3, [], weights);
    const result = astar(grid, { x: 0, y: 0 }, { x: 2, y: 0 }, { allowDiagonal: false });

    expect(result.found).toBe(true);
    expect(result.path).not.toContainEqual({ x: 1, y: 0 });
  });

  it('Greedy Best-First and DFS find a path on open grid', () => {
    const grid = createTestGrid(15, 15);
    const options = { allowDiagonal: true };

    const resGreedy = greedy(grid, { x: 0, y: 0 }, { x: 14, y: 14 }, options);
    const resDfs = dfs(grid, { x: 0, y: 0 }, { x: 14, y: 14 }, options);

    expect(resGreedy.found).toBe(true);
    expect(resDfs.found).toBe(true);
    expect(resGreedy.path.length).toBeGreaterThan(0);
    expect(resDfs.path.length).toBeGreaterThan(0);
  });

  it('verifies diagonal movement gives shorter distance along diagonals', () => {
    const grid = createTestGrid(11, 11);
    const s: Point = { x: 0, y: 0 };
    const e: Point = { x: 10, y: 10 };

    const resOrthogonal = astar(grid, s, e, { allowDiagonal: false, heuristic: 'manhattan' });
    const resDiagonal = astar(grid, s, e, { allowDiagonal: true, heuristic: 'octile' });

    // Orthogonal: 10 + 10 = 20 steps
    expect(resOrthogonal.pathLength).toBe(20);
    // Diagonal: 10 * √2 ≈ 14.14
    expect(resDiagonal.pathLength).toBeCloseTo(10 * Math.SQRT2, 3);
    expect(resDiagonal.pathLength).toBeLessThan(resOrthogonal.pathLength);
  });

  it('rejects invalid weights and non-integer endpoints across dijkstra, bfs, dfs, and greedy', () => {
    const weights = new Array(9).fill(1);
    weights[1] = -5;
    weights[4] = Number.NaN;
    const grid = createTestGrid(3, 3, [], weights);

    for (const fn of [astar, dijkstra]) {
      const res = fn(grid, { x: 0, y: 0 }, { x: 2, y: 0 }, { allowDiagonal: false });
      expect(res.found).toBe(true);
      expect(res.path).not.toContainEqual({ x: 1, y: 0 });
      expect(res.path).not.toContainEqual({ x: 1, y: 1 });
    }

    for (const fn of [astar, dijkstra, bfs, dfs, greedy]) {
      expect(fn(grid, { x: 0.5, y: 0 }, { x: 2, y: 2 }, { allowDiagonal: false }).found).toBe(false);
      expect(fn({ width: 0, height: 3, cells: new Uint8Array(9) }, { x: 0, y: 0 }, { x: 1, y: 1 }, { allowDiagonal: false }).found).toBe(false);
    }
  });

  it('enforces strict no_corner_cutting diagonal policy when requested', () => {
    // 0 1 0
    // 0 0 0
    // 0 0 0
    const grid = createTestGrid(3, 3, [{ x: 1, y: 0 }]);

    const squeezeRes = astar(grid, { x: 0, y: 0 }, { x: 2, y: 1 }, {
      allowDiagonal: true,
      heuristic: 'octile',
      diagonalPolicy: 'allow_single_corner',
    });
    expect(squeezeRes.found).toBe(true);
    // Allows diagonal (0,0) -> (1,1) past single orthogonal wall at (1,0)
    expect(squeezeRes.path[1]).toEqual({ x: 1, y: 1 });

    const strictRes = astar(grid, { x: 0, y: 0 }, { x: 2, y: 1 }, {
      allowDiagonal: true,
      heuristic: 'octile',
      diagonalPolicy: 'no_corner_cutting',
    });
    expect(strictRes.found).toBe(true);
    // Cannot cut diagonally past wall at (1,0); must go (0,0) -> (0,1) -> (1,1) -> (2,1)
    expect(strictRes.path[1]).toEqual({ x: 0, y: 1 });
    expect(strictRes.pathLength).toBeCloseTo(3, 4);
  });

  it('preserves A* optimality when grid weights contain sub-unit values (< 1.0)', () => {
    // Row 0 has normal weight 1; Row 2 has fast highway weight 0.25
    const width = 6;
    const height = 4;
    const weights = new Array(width * height).fill(1.0);
    for (let x = 0; x < width; x++) {
      weights[2 * width + x] = 0.25;
    }
    const grid = createTestGrid(width, height, [], weights);
    const s = { x: 0, y: 0 };
    const e = { x: 5, y: 0 };

    const resDij = dijkstra(grid, s, e, { allowDiagonal: false });
    const resAst = astar(grid, s, e, { allowDiagonal: false, heuristic: 'manhattan' });

    expect(resDij.found).toBe(true);
    expect(resAst.found).toBe(true);
    expect(resAst.pathLength).toBeCloseTo(resDij.pathLength, 5);
  });

  it('keeps DFS step count bounded without duplicate stack frontier bloat', () => {
    const grid = createTestGrid(50, 50);
    const res = dfs(grid, { x: 0, y: 0 }, { x: 49, y: 49 }, { allowDiagonal: true });
    expect(res.found).toBe(true);
    // At most 1 frontier + 1 visit + 1 path per cell => <= 3 * 2500
    expect(res.steps.length).toBeLessThanOrEqual(3 * 50 * 50);
  });
});
