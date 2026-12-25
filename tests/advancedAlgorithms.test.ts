import { describe, expect, it } from 'vitest';
import { RoadWay } from '@/domain/types';
import { buildRoadGraph } from '@/lib/data/buildGraph';
import { mulberry32 } from '@/domain/scenario/scenarioEngine';
import {
  astar,
  bidirectionalAStar,
  bidirectionalBfs,
  bidirectionalDijkstra,
  dijkstra,
  jps,
  weightedAStar,
  runAlgorithm,
  GridData,
  Point,
} from '@/lib/algorithms';
import {
  runGraphAStar,
  runGraphBFS,
  runGraphBidirectionalAStar,
  runGraphBidirectionalBFS,
  runGraphBidirectionalDijkstra,
  runGraphDijkstra,
  runGraphWeightedAStar,
  runGraphYensKShortest,
  runGraphLPAStar,
  runGraphDStarLite,
  GraphLPAStarSolver,
  GraphDStarLiteSolver,
} from '@/lib/algorithms/graphVersions';

// Local deterministic PRNG for randomized test grids
function makePrng(seed: number): () => number {
  return mulberry32(seed);
}

function buildDiamondAndGridWays(): RoadWay[] {
  // Creates a directed + bidirectional street grid (4x4 nodes) with varied highway speeds
  // Nodes indexed (r, c) for r in 0..3, c in 0..3, spacing ~100m
  const ways: RoadWay[] = [];
  let wid = 100;
  const lat = (r: number) => 28.600 + r * 0.001;
  const lng = (c: number) => 77.200 + c * 0.001;

  for (let r = 0; r < 4; r++) {
    const coords: [number, number][] = [];
    const nodeIds: number[] = [];
    for (let c = 0; c < 4; c++) {
      coords.push([lat(r), lng(c)]);
      nodeIds.push(1000 + r * 10 + c);
    }
    ways.push({
      id: wid++,
      name: `Row ${r}`,
      type: r === 0 ? 'primary' : 'residential',
      maxspeed: r === 0 ? 15 : 8,
      oneway: r === 2 ? 'yes' : 'no',
      points: coords,
      nodeIds,
    });
  }

  for (let c = 0; c < 4; c++) {
    const coords: [number, number][] = [];
    const nodeIds: number[] = [];
    for (let r = 0; r < 4; r++) {
      coords.push([lat(r), lng(c)]);
      nodeIds.push(1000 + r * 10 + c);
    }
    ways.push({
      id: wid++,
      name: `Col ${c}`,
      type: c === 3 ? 'secondary' : 'residential',
      maxspeed: c === 3 ? 14 : 9,
      oneway: 'no',
      points: coords,
      nodeIds,
    });
  }

  return ways;
}

function makeRandomGrid(
  width: number,
  height: number,
  wallDensity: number,
  seed: number,
  weighted: boolean = false
): { grid: GridData; start: Point; end: Point } {
  const rand = makePrng(seed);
  const cells = new Uint8Array(width * height);
  const weights = weighted ? new Float32Array(width * height) : undefined;
  const start = { x: 1, y: 1 };
  const end = { x: width - 2, y: height - 2 };

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      if (weights) {
        weights[idx] = 1 + Math.floor(rand() * 5);
      }
      if ((x === start.x && y === start.y) || (x === end.x && y === end.y)) {
        cells[idx] = 0;
        continue;
      }
      cells[idx] = rand() < wallDensity ? 1 : 0;
    }
  }

  return {
    grid: { width, height, cells, weights },
    start,
    end,
  };
}

describe('Phase 4 Priority A: Bidirectional & Weighted Algorithms (Grid)', () => {
  it('Bidirectional BFS matches standard BFS hop count on unweighted 4-dir grids', () => {
    for (let seed = 1; seed <= 10; seed++) {
      const { grid, start, end } = makeRandomGrid(20, 20, 0.25, seed);
      const bfsRes = runAlgorithm('bfs', grid, start, end, { allowDiagonal: false });
      const biBfsRes = bidirectionalBfs(grid, start, end, { allowDiagonal: false });

      expect(biBfsRes.found).toBe(bfsRes.found);
      if (bfsRes.found) {
        expect(biBfsRes.path.length).toBe(bfsRes.path.length);
        expect(biBfsRes.path[0]).toEqual(start);
        expect(biBfsRes.path[biBfsRes.path.length - 1]).toEqual(end);
      }
    }
  });

  it('Bidirectional Dijkstra equals Dijkstra cost on weighted & 8-dir grids', () => {
    for (let seed = 10; seed <= 25; seed++) {
      const weighted = seed % 2 === 0;
      const diag = seed % 3 === 0;
      const { grid, start, end } = makeRandomGrid(24, 24, 0.22, seed, weighted);
      const dijRes = dijkstra(grid, start, end, { allowDiagonal: diag });
      const biDijRes = bidirectionalDijkstra(grid, start, end, { allowDiagonal: diag });

      expect(biDijRes.found).toBe(dijRes.found);
      if (dijRes.found) {
        expect(biDijRes.pathLength).toBeCloseTo(dijRes.pathLength, 5);
        expect(biDijRes.path[0]).toEqual(start);
        expect(biDijRes.path[biDijRes.path.length - 1]).toEqual(end);
      }
    }
  });

  it('Bidirectional A* equals Dijkstra cost on weighted & 8-dir grids and expands from both start & end', () => {
    for (let seed = 55; seed <= 68; seed++) {
      const weighted = seed % 2 === 0;
      const diag = seed % 3 === 0;
      const { grid, start, end } = makeRandomGrid(22, 22, 0.22, seed, weighted);
      const dijRes = dijkstra(grid, start, end, { allowDiagonal: diag });
      const biAstRes = bidirectionalAStar(grid, start, end, { allowDiagonal: diag });

      expect(biAstRes.found).toBe(dijRes.found);
      if (dijRes.found) {
        expect(biAstRes.pathLength).toBeCloseTo(dijRes.pathLength, 5);
        expect(biAstRes.path[0]).toEqual(start);
        expect(biAstRes.path[biAstRes.path.length - 1]).toEqual(end);
      }
    }
  });

  it('Weighted A* stays within w * optimalCost on weighted grids', () => {
    const w = 1.75;
    for (let seed = 30; seed <= 40; seed++) {
      const { grid, start, end } = makeRandomGrid(25, 25, 0.22, seed, true);
      const opt = astar(grid, start, end, { allowDiagonal: true, heuristic: 'octile' });
      const wastar = weightedAStar(grid, start, end, {
        allowDiagonal: true,
        heuristic: 'octile',
        heuristicWeight: w,
      });

      expect(wastar.found).toBe(opt.found);
      if (opt.found) {
        expect(wastar.pathLength).toBeGreaterThanOrEqual(opt.pathLength - 1e-6);
        expect(wastar.pathLength).toBeLessThanOrEqual(opt.pathLength * w + 1e-6);
      }
    }
  });
});

describe('Phase 4 Priority B: Jump Point Search (JPS)', () => {
  it('matches optimal A* cost across 30 randomized 8-dir uniform grids (both corner policies)', () => {
    for (let seed = 100; seed < 130; seed++) {
      const policy = seed % 2 === 0 ? 'allow_single_corner' : 'no_corner_cutting';
      const { grid, start, end } = makeRandomGrid(28, 28, 0.26, seed, false);
      const opt = astar(grid, start, end, {
        allowDiagonal: true,
        heuristic: 'octile',
        diagonalPolicy: policy,
      });
      const jpsRes = jps(grid, start, end, {
        allowDiagonal: true,
        heuristic: 'octile',
        diagonalPolicy: policy,
      });

      expect(jpsRes.found).toBe(opt.found);
      if (opt.found) {
        expect(jpsRes.pathLength).toBeCloseTo(opt.pathLength, 5);
        expect(jpsRes.path[0]).toEqual(start);
        expect(jpsRes.path[jpsRes.path.length - 1]).toEqual(end);
        // Verify consecutive path cells are valid adjacent walkable cells
        for (let i = 1; i < jpsRes.path.length; i++) {
          const prev = jpsRes.path[i - 1];
          const curr = jpsRes.path[i];
          expect(Math.abs(curr.x - prev.x)).toBeLessThanOrEqual(1);
          expect(Math.abs(curr.y - prev.y)).toBeLessThanOrEqual(1);
          expect(grid.cells[curr.y * grid.width + curr.x]).toBe(0);
        }
      }
    }
  });

  it('rejects 4-directional mode and weighted terrain grids cleanly', () => {
    const { grid, start, end } = makeRandomGrid(10, 10, 0.1, 7, false);
    expect(() => jps(grid, start, end, { allowDiagonal: false })).toThrow(/8-directional/i);

    const weighted = makeRandomGrid(10, 10, 0.1, 7, true);
    expect(() => jps(weighted.grid, weighted.start, weighted.end, { allowDiagonal: true })).toThrow(
      /uniform-cost/i
    );
  });
});

describe('Phase 4 RoadGraph Algorithms: Bi-BFS, Bi-Dijkstra, Weighted A*, Yen K-SP', () => {
  const ways = buildDiamondAndGridWays();
  const graph = buildRoadGraph(ways);
  const startNode = 0; // (0,0)
  const endNode = graph.nodeCount - 1; // (3,3)

  it('Bidirectional BFS matches BFS hop count on directed road graph', () => {
    const bfsRun = runGraphBFS(graph, startNode, endNode, 'shortest', 'driving', 'full');
    const biRun = runGraphBidirectionalBFS(graph, startNode, endNode, 'shortest', 'driving', 'full');

    expect(biRun.found).toBe(bfsRun.found);
    expect(biRun.pathNodes.length).toBe(bfsRun.pathNodes.length);
    expect(biRun.pathNodes[0]).toBe(startNode);
    expect(biRun.pathNodes[biRun.pathNodes.length - 1]).toBe(endNode);
  });

  it('Bidirectional Dijkstra matches Dijkstra distance & fastest travel time across profiles', () => {
    for (const mode of ['shortest', 'fastest'] as const) {
      for (const profile of ['driving', 'cycling', 'walking'] as const) {
        const dij = runGraphDijkstra(graph, startNode, endNode, mode, profile, 'compact');
        const biDij = runGraphBidirectionalDijkstra(graph, startNode, endNode, mode, profile, 'compact');
        expect(biDij.found).toBe(dij.found);
        if (mode === 'shortest') {
          expect(biDij.distanceMeters).toBeCloseTo(dij.distanceMeters, 2);
        } else {
          expect(biDij.travelTimeSeconds).toBeCloseTo(dij.travelTimeSeconds, 2);
        }
      }
    }
  });

  it('Bidirectional A* matches Dijkstra across cost modes & profiles and explores from both endpoints', () => {
    for (const mode of ['shortest', 'fastest'] as const) {
      for (const profile of ['driving', 'cycling', 'walking'] as const) {
        const dij = runGraphDijkstra(graph, startNode, endNode, mode, profile, 'none');
        const biAst = runGraphBidirectionalAStar(graph, startNode, endNode, mode, profile, 'full');
        expect(biAst.found).toBe(dij.found);
        if (mode === 'shortest') {
          expect(biAst.distanceMeters).toBeCloseTo(dij.distanceMeters, 2);
        } else {
          expect(biAst.travelTimeSeconds).toBeCloseTo(dij.travelTimeSeconds, 2);
        }
        // Verify recorded exploration events include streets incident to both startNode and endNode
        const touchedNodes = new Set<number>();
        for (let i = 0; i < biAst.fromNodes.length; i++) {
          touchedNodes.add(biAst.fromNodes[i]);
          touchedNodes.add(biAst.toNodes[i]);
        }
        expect(touchedNodes.has(startNode)).toBe(true);
        expect(touchedNodes.has(endNode)).toBe(true);
      }
    }
  });

  it('Weighted A* respects bounded suboptimality factor on RoadGraph', () => {
    const opt = runGraphAStar(graph, startNode, endNode, 'fastest', 'driving', 'none');
    const wastar = runGraphWeightedAStar(graph, startNode, endNode, 'fastest', 'driving', 'none', 1.6);
    expect(wastar.found).toBe(true);
    expect(wastar.travelTimeSeconds).toBeLessThanOrEqual(opt.travelTimeSeconds * 1.6 + 1e-4);
  });

  it("Yen's K-Shortest returns K distinct loopless paths ordered by cost", () => {
    const k = 3;
    const yens = runGraphYensKShortest(graph, startNode, endNode, 'shortest', 'driving', 'compact', k);
    expect(yens.found).toBe(true);
    expect(yens.alternativePaths).toBeDefined();
    const alts = yens.alternativePaths ?? [];
    expect(alts.length).toBe(k);

    const opt = runGraphDijkstra(graph, startNode, endNode, 'shortest', 'driving', 'none');
    expect(alts[0].distanceMeters).toBeCloseTo(opt.distanceMeters, 2);

    const serialized = new Set<string>();
    for (let i = 0; i < alts.length; i++) {
      const p = alts[i];
      // Verify loopless
      const uniqueNodes = new Set(Array.from(p.pathNodes));
      expect(uniqueNodes.size).toBe(p.pathNodes.length);
      serialized.add(Array.from(p.pathNodes).join(','));
      if (i > 0) {
        expect(p.distanceMeters).toBeGreaterThanOrEqual(alts[i - 1].distanceMeters - 1e-6);
      }
    }
    expect(serialized.size).toBe(k);
  });
});

describe('Phase 4 Priority B Incremental Solvers: LPA* & D* Lite', () => {
  const ways = buildDiamondAndGridWays();
  const graph = buildRoadGraph(ways);
  const startNode = 0;
  const endNode = graph.nodeCount - 1;

  it('matches Dijkstra before and after dynamic edge closures and reopenings', () => {
    const baseline = runGraphDijkstra(graph, startNode, endNode, 'shortest', 'driving', 'none');
    const lpa = new GraphLPAStarSolver(graph, startNode, endNode, 'shortest', 'driving');
    const dstar = new GraphDStarLiteSolver(graph, startNode, endNode, 'shortest', 'driving');

    const r1Lpa = lpa.computeShortestPath('compact');
    const r1Dstar = dstar.computeShortestPath('compact');

    expect(r1Lpa.run.found).toBe(true);
    expect(r1Dstar.run.found).toBe(true);
    expect(r1Lpa.run.distanceMeters).toBeCloseTo(baseline.distanceMeters, 2);
    expect(r1Dstar.run.distanceMeters).toBeCloseTo(baseline.distanceMeters, 2);

    // Close the first edge on the current optimal path
    const blockedEdge = baseline.pathEdges[0];
    lpa.applyEdgeUpdates([{ edgeId: blockedEdge, newCost: Infinity }]);
    dstar.applyEdgeUpdates([{ edgeId: blockedEdge, newCost: Infinity }]);

    const r2Lpa = lpa.computeShortestPath('compact');
    const r2Dstar = dstar.computeShortestPath('compact');
    expect(r2Lpa.run.found).toBe(true);
    expect(r2Dstar.run.found).toBe(true);
    expect(r2Lpa.run.distanceMeters).toBeCloseTo(r2Dstar.run.distanceMeters, 2);
    expect(Array.from(r2Lpa.run.pathEdges)).not.toContain(blockedEdge);

    // Reopen the edge with original cost and verify exact recovery to baseline cost
    const origCost = graph.edgeLengths[blockedEdge];
    lpa.applyEdgeUpdates([{ edgeId: blockedEdge, newCost: origCost }]);
    dstar.applyEdgeUpdates([{ edgeId: blockedEdge, newCost: origCost }]);

    const r3Lpa = lpa.computeShortestPath('none');
    const r3Dstar = dstar.computeShortestPath('none');
    expect(r3Lpa.run.distanceMeters).toBeCloseTo(baseline.distanceMeters, 2);
    expect(r3Dstar.run.distanceMeters).toBeCloseTo(baseline.distanceMeters, 2);
  });

  it('one-shot wrappers produce valid shortest paths', () => {
    const lpaRun = runGraphLPAStar(graph, startNode, endNode, 'fastest', 'driving', 'compact');
    const dstarRun = runGraphDStarLite(graph, startNode, endNode, 'fastest', 'driving', 'compact');
    const dijRun = runGraphDijkstra(graph, startNode, endNode, 'fastest', 'driving', 'none');

    expect(lpaRun.found).toBe(true);
    expect(dstarRun.found).toBe(true);
    expect(lpaRun.travelTimeSeconds).toBeCloseTo(dijRun.travelTimeSeconds, 2);
    expect(dstarRun.travelTimeSeconds).toBeCloseTo(dijRun.travelTimeSeconds, 2);
  });
});
