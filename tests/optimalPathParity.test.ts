import { describe, expect, it } from 'vitest';
import { runAlgorithm } from '@/lib/algorithms';
import { GridData, Point } from '@/lib/algorithms/types';
import { mulberry32 } from '@/domain/scenario/scenarioEngine';
import { buildSyntheticRoadNetwork } from '@/domain/benchmark/benchmarkEngine';
import { buildRoadGraph } from '@/lib/data/buildGraph';
import { runGraphAlgorithm } from '@/lib/algorithms/graphVersions';
import { RawTurnRestriction, RoadWay } from '@/domain/types';

function makeRandomGrid(
  width: number,
  height: number,
  seed: number,
  wallProb: number,
  weighted: boolean,
  minWeight = 1,
  maxWeightSpan = 8
): { grid: GridData; start: Point; end: Point } {
  const rand = mulberry32(seed);
  const cells = new Uint8Array(width * height);
  const weights = weighted ? new Float32Array(width * height) : undefined;
  const start = { x: 1, y: 1 };
  const end = { x: width - 2, y: height - 2 };

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      if (weights) {
        weights[idx] = minWeight + Math.floor(rand() * maxWeightSpan);
      }
      if ((x === start.x && y === start.y) || (x === end.x && y === end.y)) {
        continue;
      }
      if (rand() < wallProb) cells[idx] = 1;
    }
  }
  return { grid: { width, height, cells, weights }, start, end };
}

function assertValidPathGeometry(
  grid: GridData,
  path: Point[],
  start: Point,
  end: Point,
  allowDiagonal: boolean
): void {
  expect(path.length).toBeGreaterThanOrEqual(1);
  expect(path[0]).toEqual(start);
  expect(path[path.length - 1]).toEqual(end);

  for (let i = 0; i < path.length; i++) {
    const p = path[i];
    expect(p.x).toBeGreaterThanOrEqual(0);
    expect(p.x).toBeLessThan(grid.width);
    expect(p.y).toBeGreaterThanOrEqual(0);
    expect(p.y).toBeLessThan(grid.height);
    expect(grid.cells[p.y * grid.width + p.x]).toBe(0);

    if (i > 0) {
      const prev = path[i - 1];
      const dx = Math.abs(p.x - prev.x);
      const dy = Math.abs(p.y - prev.y);
      // No duplicated meeting node (dx === 0 && dy === 0) and single-cell transitions only
      expect(dx + dy).toBeGreaterThan(0);
      expect(dx).toBeLessThanOrEqual(1);
      expect(dy).toBeLessThanOrEqual(1);
      if (!allowDiagonal) {
        expect(dx + dy).toBe(1);
      }
    }
  }
}

describe('Randomized Optimality Parity & Exploration Tightness', () => {
  it('matches plain Dijkstra cost on 20 random unweighted 4-dir grids across optimal algos & equal-cost BFS', () => {
    for (let seed = 200; seed < 220; seed++) {
      const { grid, start, end } = makeRandomGrid(28, 28, seed, 0.24, false);
      const ref = runAlgorithm('dijkstra', grid, start, end, {
        allowDiagonal: false,
        recordingLevel: 'none',
      });

      for (const algo of [
        'astar',
        'bidirectional_dijkstra',
        'bidirectional_astar',
        'bfs',
        'bidirectional_bfs',
      ] as const) {
        const res = runAlgorithm(algo, grid, start, end, {
          allowDiagonal: false,
          heuristic: 'manhattan',
          recordingLevel: 'none',
        });
        expect(res.found).toBe(ref.found);
        if (ref.found) {
          expect(res.pathLength).toBeCloseTo(ref.pathLength, 5);
          assertValidPathGeometry(grid, res.path, start, end, false);
        }
      }
    }
  });

  it('matches plain Dijkstra cost on 20 random unweighted 8-dir grids across A*, Bi-Dijkstra, Bi-A*, and JPS', () => {
    for (let seed = 300; seed < 320; seed++) {
      const { grid, start, end } = makeRandomGrid(28, 28, seed, 0.24, false);
      const ref = runAlgorithm('dijkstra', grid, start, end, {
        allowDiagonal: true,
        recordingLevel: 'none',
      });

      for (const algo of [
        'astar',
        'bidirectional_dijkstra',
        'bidirectional_astar',
        'jps',
      ] as const) {
        const res = runAlgorithm(algo, grid, start, end, {
          allowDiagonal: true,
          heuristic: 'octile',
          recordingLevel: 'none',
        });
        expect(res.found).toBe(ref.found);
        if (ref.found) {
          expect(res.pathLength).toBeCloseTo(ref.pathLength, 5);
          assertValidPathGeometry(grid, res.path, start, end, true);
        }
      }
    }
  });

  it('matches plain Dijkstra cost on 25 random weighted 4-dir & 8-dir grids (including minW > 1 and sub-unit weights)', () => {
    for (let seed = 400; seed < 425; seed++) {
      const allowDiagonal = seed % 2 === 0;
      const minW = seed % 3 === 0 ? 3 : 1;
      const { grid, start, end } = makeRandomGrid(26, 26, seed, 0.2, true, minW, 8);
      if (seed % 5 === 0 && grid.weights) {
        // Inject sub-unit fast lanes to verify heuristic down-scaling optimality
        for (let x = 2; x < 24; x++) {
          if (grid.cells[13 * 26 + x] === 0) grid.weights[13 * 26 + x] = 0.25;
        }
      }

      const ref = runAlgorithm('dijkstra', grid, start, end, {
        allowDiagonal,
        recordingLevel: 'none',
      });

      for (const algo of [
        'astar',
        'bidirectional_dijkstra',
        'bidirectional_astar',
      ] as const) {
        const res = runAlgorithm(algo, grid, start, end, {
          allowDiagonal,
          heuristic: allowDiagonal ? 'octile' : 'manhattan',
          recordingLevel: 'none',
        });
        expect(res.found).toBe(ref.found);
        if (ref.found) {
          expect(res.pathLength).toBeCloseTo(ref.pathLength, 5);
          assertValidPathGeometry(grid, res.path, start, end, allowDiagonal);
        }
      }

      const wAstar = runAlgorithm('weighted_astar', grid, start, end, {
        allowDiagonal,
        heuristic: allowDiagonal ? 'octile' : 'manhattan',
        heuristicWeight: 1.5,
        recordingLevel: 'none',
      });
      expect(wAstar.found).toBe(ref.found);
      if (ref.found) {
        expect(wAstar.pathLength).toBeGreaterThanOrEqual(ref.pathLength - 1e-6);
        expect(wAstar.pathLength).toBeLessThanOrEqual(ref.pathLength * 1.5 + 1e-6);
      }
    }
  });

  it('prunes open-grid tie diamonds sharply via smallest-h tie-breaking', () => {
    const grid: GridData = {
      width: 40,
      height: 40,
      cells: new Uint8Array(40 * 40),
    };
    const start = { x: 1, y: 5 };
    const end = { x: 38, y: 22 };

    const dij = runAlgorithm('dijkstra', grid, start, end, {
      allowDiagonal: true,
      recordingLevel: 'none',
    });
    const astOct = runAlgorithm('astar', grid, start, end, {
      allowDiagonal: true,
      heuristic: 'octile',
      recordingLevel: 'none',
    });
    const biAstOct = runAlgorithm('bidirectional_astar', grid, start, end, {
      allowDiagonal: true,
      heuristic: 'octile',
      recordingLevel: 'none',
    });

    expect(astOct.pathLength).toBeCloseTo(dij.pathLength, 5);
    expect(biAstOct.pathLength).toBeCloseTo(dij.pathLength, 5);
    expect(astOct.visitedCount).toBeLessThanOrEqual(45);
    expect(biAstOct.visitedCount).toBeLessThanOrEqual(60);
    expect(astOct.visitedCount).toBeLessThan(dij.visitedCount * 0.1);
  });

  it('maintains balanced-potential bidirectional road parity across directed & turn-restricted graphs', () => {
    const { ways } = buildSyntheticRoadNetwork(10, 10, 88);
    const graph = buildRoadGraph(ways);
    for (const mode of ['shortest', 'fastest'] as const) {
      const dij = runGraphAlgorithm('dijkstra', graph, 0, graph.nodeCount - 1, mode, 'driving', 'none');
      const ast = runGraphAlgorithm('astar', graph, 0, graph.nodeCount - 1, mode, 'driving', 'none');
      const biDij = runGraphAlgorithm('bidirectional_dijkstra', graph, 0, graph.nodeCount - 1, mode, 'driving', 'none');
      const biAst = runGraphAlgorithm('bidirectional_astar', graph, 0, graph.nodeCount - 1, mode, 'driving', 'none');

      expect(dij.found).toBe(true);
      expect(ast.found).toBe(true);
      expect(biDij.found).toBe(true);
      expect(biAst.found).toBe(true);
      expect(ast.distanceMeters).toBeCloseTo(dij.distanceMeters, 2);
      expect(biDij.distanceMeters).toBeCloseTo(dij.distanceMeters, 2);
      expect(biAst.distanceMeters).toBeCloseTo(dij.distanceMeters, 2);
      expect(biAst.travelTimeSeconds).toBeCloseTo(dij.travelTimeSeconds, 2);
    }

    // Turn-restricted road graph check (via balanced potentials in graphBidirectionalTurnAware)
    const restrictedWays: RoadWay[] = [
      { id: 1, type: 'primary', points: [[48.850, 2.350], [48.850, 2.355]], nodeIds: [1, 2] },
      { id: 2, type: 'primary', points: [[48.850, 2.355], [48.852, 2.355]], nodeIds: [2, 3] },
      { id: 3, type: 'residential', points: [[48.850, 2.355], [48.848, 2.355]], nodeIds: [2, 4] },
      { id: 4, type: 'residential', points: [[48.848, 2.355], [48.848, 2.358], [48.852, 2.355]], nodeIds: [4, 5, 3] },
    ];
    const restrictions: RawTurnRestriction[] = [
      { id: 1, fromWayId: 1, viaNodeOsmId: 2, toWayId: 2, kind: 'no_left_turn' },
    ];
    const trGraph = buildRoadGraph(restrictedWays, restrictions);
    const dijTr = runGraphAlgorithm('dijkstra', trGraph, 0, 2, 'shortest', 'driving', 'none');
    const biAstTr = runGraphAlgorithm('bidirectional_astar', trGraph, 0, 2, 'shortest', 'driving', 'none');
    expect(dijTr.found).toBe(true);
    expect(biAstTr.found).toBe(true);
    expect(biAstTr.distanceMeters).toBeCloseTo(dijTr.distanceMeters, 2);
    expect(Array.from(biAstTr.pathNodes)).toEqual(Array.from(dijTr.pathNodes));
  });
});
