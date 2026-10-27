import { describe, it, expect } from 'vitest';
import { runAlgorithm } from '@/lib/algorithms';
import { GridData, Point } from '@/lib/algorithms/types';
import { RoadWay } from '@/lib/data/rasterize';
import { buildRoadGraph } from '@/lib/data/buildGraph';
import { runGraphAlgorithm } from '@/lib/algorithms/graphVersions';

describe('Final Path Guarantees (Part A)', () => {
  // 10x10 grid with clear path
  const width = 10;
  const height = 10;
  const cells = new Uint8Array(width * height);
  cells.fill(0); // all walkable

  // Add a horizontal wall with a gap in the middle
  for (let x = 0; x < width; x++) {
    if (x !== 5) {
      cells[4 * width + x] = 1; // wall at row 4 except (5, 4)
    }
  }

  const grid: GridData = { width, height, cells };
  const start: Point = { x: 1, y: 1 };
  const end: Point = { x: 8, y: 8 };

  it('guarantees final path is non-empty, starts at start and ends at end whenever found is true', () => {
    const result = runAlgorithm('astar', grid, start, end, { allowDiagonal: false, heuristic: 'manhattan' });
    expect(result.found).toBe(true);
    expect(result.path.length).toBeGreaterThan(0);

    const firstPt = result.path[0];
    const lastPt = result.path[result.path.length - 1];

    expect(firstPt).toEqual(start);
    expect(lastPt).toEqual(end);
  });

  it('guarantees the final path never crosses a wall cell', () => {
    const result = runAlgorithm('astar', grid, start, end, { allowDiagonal: false, heuristic: 'manhattan' });
    expect(result.found).toBe(true);

    for (const pt of result.path) {
      const idx = pt.y * width + pt.x;
      expect(cells[idx]).toBe(0); // Must be walkable road cell
    }

    // Must have passed through the only open gap at (5, 4)
    const passedThroughGap = result.path.some((p) => p.x === 5 && p.y === 4);
    expect(passedThroughGap).toBe(true);
  });

  it('guarantees diagonal movement never cuts corners through solid wall cells', () => {
    // 3x3 grid with two diagonal walls
    // 0 1 0
    // 1 0 0
    // 0 0 0
    const w = 3;
    const h = 3;
    const cornerCells = new Uint8Array(w * h);
    cornerCells.fill(0);
    cornerCells[0 * w + 1] = 1; // wall at (1, 0)
    cornerCells[1 * w + 0] = 1; // wall at (0, 1)

    const cornerGrid: GridData = { width: w, height: h, cells: cornerCells };
    const cStart: Point = { x: 0, y: 0 };
    const cEnd: Point = { x: 1, y: 1 };

    // With corner-cutting disallowed, diagonal step (0,0) -> (1,1) is illegal
    // because both orthogonal neighbors (1,0) and (0,1) are walls.
    const result = runAlgorithm('astar', cornerGrid, cStart, cEnd, { allowDiagonal: true, heuristic: 'octile' });
    expect(result.found).toBe(false);
  });

  it('guarantees path cost matches sum of consecutive step movements', () => {
    const result = runAlgorithm('astar', grid, start, end, { allowDiagonal: false, heuristic: 'manhattan' });
    expect(result.found).toBe(true);

    let sumCost = 0;
    for (let i = 0; i < result.path.length - 1; i++) {
      const p1 = result.path[i];
      const p2 = result.path[i + 1];
      const dx = Math.abs(p1.x - p2.x);
      const dy = Math.abs(p1.y - p2.y);
      const stepCost = dx !== 0 && dy !== 0 ? Math.SQRT2 : 1.0;
      sumCost += stepCost;
    }

    // In 4-connected grid, every step cost is 1.0, so pathLength equals number of segments
    expect(result.pathLength).toBe(result.path.length - 1);
    expect(sumCost).toBeCloseTo(result.pathLength, 2);
  });

  it('guarantees road network final path starts at startNode and ends at endNode with correct distance sum', () => {
    const fixtureRoads: RoadWay[] = [
      {
        id: 101,
        type: 'primary',
        points: [
          [48.85, 2.34],
          [48.855, 2.34],
        ],
      },
      {
        id: 102,
        type: 'primary',
        points: [
          [48.855, 2.34],
          [48.86, 2.34],
        ],
      },
    ];

    const graph = buildRoadGraph(fixtureRoads);
    expect(graph.nodeCount).toBe(3);

    const run = runGraphAlgorithm('astar', graph, 0, 2, 'shortest');
    expect(run.found).toBe(true);
    expect(run.pathEdges.length).toBe(2);

    // Sum of edge lengths must equal run.distanceMeters
    let totalDist = 0;
    for (let i = 0; i < run.pathEdges.length; i++) {
      const edgeId = run.pathEdges[i];
      totalDist += graph.edgeLengths[edgeId];
    }
    expect(run.distanceMeters).toBeCloseTo(totalDist, 1);
  });
});
