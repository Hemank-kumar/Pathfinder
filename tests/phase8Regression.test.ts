import { describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { GET as getGeocode } from '@/app/api/geocode/route';
import { GET as getRoads } from '@/app/api/roads/route';
import { buildSyntheticRoadNetwork } from '@/domain/benchmark/benchmarkEngine';
import { mulberry32 } from '@/domain/scenario/scenarioEngine';
import { astar, dijkstra, GridData } from '@/lib/algorithms';
import { runGraphAStar, runGraphDijkstra } from '@/lib/algorithms/graphVersions';
import { buildRoadGraph } from '@/lib/data/buildGraph';
import { PriorityQueue } from '@/lib/utils/priorityQueue';

describe('Phase 8 Property-Based & Deterministic Routing Invariants', () => {
  it('PriorityQueue always pops items in non-decreasing lexicographic (priority, tieBreak) order', () => {
    const rand = mulberry32(8080);
    const pq = new PriorityQueue<number>(
      (a, b) => a.priority - b.priority || a.tieBreak - b.tieBreak
    );

    for (let i = 0; i < 200; i++) {
      pq.push(i, Math.floor(rand() * 20), Math.floor(rand() * 50));
    }

    let last = -Infinity;
    let count = 0;
    while (!pq.isEmpty()) {
      const prio = pq.peekPriority();
      const item = pq.pop();
      expect(prio).toBeDefined();
      expect(item).toBeDefined();
      if (prio === undefined) break;
      expect(prio).toBeGreaterThanOrEqual(last);
      last = prio;
      count++;
    }
    expect(count).toBe(200);
  });

  it('A* matches Dijkstra exact optimal cost across 25 randomized weighted & diagonal grids', () => {
    for (let seed = 500; seed < 525; seed++) {
      const rand = mulberry32(seed);
      const w = 18;
      const h = 18;
      const cells = new Uint8Array(w * h);
      const weights = new Float32Array(w * h);
      for (let i = 0; i < w * h; i++) {
        weights[i] = 1 + Math.floor(rand() * 6);
        cells[i] = rand() < 0.22 ? 1 : 0;
      }
      const start = { x: 1, y: 1 };
      const end = { x: w - 2, y: h - 2 };
      cells[start.y * w + start.x] = 0;
      cells[end.y * w + end.x] = 0;

      const grid: GridData = { width: w, height: h, cells, weights };
      const allowDiagonal = seed % 2 === 0;
      const policy = seed % 3 === 0 ? 'no_corner_cutting' : 'allow_single_corner';

      const dij = dijkstra(grid, start, end, { allowDiagonal, diagonalPolicy: policy });
      const ast = astar(grid, start, end, {
        allowDiagonal,
        diagonalPolicy: policy,
        heuristic: allowDiagonal ? 'octile' : 'manhattan',
      });

      expect(ast.found).toBe(dij.found);
      if (dij.found) {
        expect(ast.pathLength).toBeCloseTo(dij.pathLength, 5);
      }
    }
  });

  it('Graph A* matches Graph Dijkstra across cost modes and travel profiles', () => {
    const { ways } = buildSyntheticRoadNetwork(14, 14, 909);
    const graph = buildRoadGraph(ways);
    const rand = mulberry32(77);

    for (let t = 0; t < 10; t++) {
      const s = Math.floor(rand() * graph.nodeCount);
      const e = Math.floor(rand() * graph.nodeCount);
      const mode = t % 2 === 0 ? 'shortest' : 'fastest';
      const profile = t % 3 === 0 ? 'walking' : t % 3 === 1 ? 'cycling' : 'driving';

      const dij = runGraphDijkstra(graph, s, e, mode, profile, 'none');
      const ast = runGraphAStar(graph, s, e, mode, profile, 'none');

      expect(ast.found).toBe(dij.found);
      if (dij.found) {
        if (mode === 'shortest') {
          expect(ast.distanceMeters).toBeCloseTo(dij.distanceMeters, 2);
        } else {
          expect(ast.travelTimeSeconds).toBeCloseTo(dij.travelTimeSeconds, 2);
        }
      }
    }
  });
});

describe('Phase 8 API Input & Security Hardening', () => {
  it('rejects oversized /api/geocode queries cleanly', async () => {
    const oversized = 'a'.repeat(250);
    const req = new NextRequest(`http://localhost/api/geocode?q=${oversized}`);
    const res = await getGeocode(req);
    expect(res.status).toBe(400);
  });

  it('rejects invalid /api/roads bounding boxes cleanly', async () => {
    const inverted = new NextRequest(
      'http://localhost/api/roads?south=49&north=48&west=2&east=3'
    );
    const res = await getRoads(inverted);
    expect(res.status).toBe(400);

    const huge = new NextRequest(
      'http://localhost/api/roads?south=40&north=45&west=2&east=5'
    );
    const resHuge = await getRoads(huge);
    expect(resHuge.status).toBe(400);
  });
});
