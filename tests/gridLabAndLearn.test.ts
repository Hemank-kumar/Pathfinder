import { describe, expect, it } from 'vitest';
import {
  compareGridHeuristics,
  exportGridLabJSON,
  generateRandomObstacles,
  generateRandomizedPrimsMaze,
  generateRecursiveDivisionMaze,
  parseAndValidateGridLabJSON,
  runGridWithWaypoints,
} from '@/domain/grid/gridLab';
import { buildEducationalTrace } from '@/domain/learn/educationalEngine';
import { createEmptyScenarioOverlay, withClosedEdges } from '@/domain/scenario/scenarioEngine';
import {
  exportScenarioJSON,
  parseAndValidateScenarioJSON,
} from '@/domain/scenario/scenarioSerializer';

describe('Phase 6 Grid Lab Engine', () => {
  it('generates deterministic seeded mazes preserving start/end/waypoints open', () => {
    const start = { x: 1, y: 1 };
    const end = { x: 18, y: 18 };
    const wp = { x: 10, y: 10 };

    const rec1 = generateRecursiveDivisionMaze(20, 20, 42, [start, wp, end]);
    const rec2 = generateRecursiveDivisionMaze(20, 20, 42, [start, wp, end]);
    expect(Array.from(rec1)).toEqual(Array.from(rec2));
    expect(rec1[start.y * 20 + start.x]).toBe(0);
    expect(rec1[end.y * 20 + end.x]).toBe(0);

    const prims = generateRandomizedPrimsMaze(21, 21, 77, [start, wp, end]);
    expect(prims[start.y * 21 + start.x]).toBe(0);
    expect(prims[wp.y * 21 + wp.x]).toBe(0);
    expect(prims[end.y * 21 + end.x]).toBe(0);

    const rnd = generateRandomObstacles(15, 15, 9, 0.3, [start, end]);
    expect(rnd[start.y * 15 + start.x]).toBe(0);
  });

  it('routes through multiple ordered waypoints with weighted terrain support', () => {
    const w = 15;
    const h = 15;
    const cells = new Uint8Array(w * h);
    const weights = new Float32Array(w * h).fill(1);
    weights[5 * w + 5] = 8;

    const start = { x: 1, y: 1 };
    const waypoint = { x: 7, y: 3 };
    const end = { x: 13, y: 13 };

    const res = runGridWithWaypoints(
      'astar',
      { width: w, height: h, cells, weights },
      start,
      [waypoint],
      end,
      { allowDiagonal: true, heuristic: 'octile' }
    );

    expect(res.found).toBe(true);
    expect(res.path[0]).toEqual(start);
    expect(res.path[res.path.length - 1]).toEqual(end);
    expect(res.path.some((p) => p.x === waypoint.x && p.y === waypoint.y)).toBe(true);
  });

  it('compares heuristic functions cleanly and round-trips validated Grid Lab JSON', () => {
    const cells = generateRandomObstacles(16, 16, 12, 0.15, [{ x: 1, y: 1 }, { x: 14, y: 14 }]);
    const weights = new Float32Array(16 * 16).fill(1);

    const rows = compareGridHeuristics(
      { width: 16, height: 16, cells },
      { x: 1, y: 1 },
      { x: 14, y: 14 },
      'astar'
    );
    expect(rows).toHaveLength(4);

    const raw = exportGridLabJSON({
      width: 16,
      height: 16,
      cells,
      weights,
      start: { x: 1, y: 1 },
      end: { x: 14, y: 14 },
      waypoints: [{ x: 7, y: 8 }],
      allowDiagonal: true,
      diagonalPolicy: 'no_corner_cutting',
      heuristic: 'octile',
    });

    const decoded = parseAndValidateGridLabJSON(raw);
    expect(decoded.ok).toBe(true);
    if (decoded.ok) {
      expect(decoded.state.diagonalPolicy).toBe('no_corner_cutting');
      expect(decoded.state.waypoints).toHaveLength(1);
    }

    const bad = parseAndValidateGridLabJSON('{"width":999,"height":10,"cells":[]}');
    expect(bad.ok).toBe(false);
  });
});

describe('Phase 6 Educational Learning Engine & Scenario Serialization', () => {
  it('captures synchronized pseudocode lines, g/h/f scores, frontier, and parents in traces', () => {
    const cells = new Uint8Array(10 * 10);
    cells[4 * 10 + 5] = 1;
    cells[5 * 10 + 5] = 1;

    for (const algo of ['astar', 'dijkstra', 'bfs', 'dfs', 'greedy'] as const) {
      const trace = buildEducationalTrace(
        algo,
        { width: 10, height: 10, cells },
        { x: 2, y: 5 },
        { x: 8, y: 5 },
        false,
        'manhattan'
      );
      expect(trace.found).toBe(true);
      expect(trace.frames.length).toBeGreaterThan(3);
      const last = trace.frames[trace.frames.length - 1];
      expect(last.action).toBe('found');
      expect(last.highlightedLine).toBe(4);
      expect(last.path.length).toBeGreaterThan(1);
      expect(Object.keys(last.scores).length).toBeGreaterThan(0);
    }
  });

  it('validates and rejects malformed scenario JSON payloads cleanly', () => {
    const overlay = withClosedEdges(createEmptyScenarioOverlay('s1', 'Closure Test', 55), [2, 5]);
    const serialized = exportScenarioJSON(overlay);
    const parsed = parseAndValidateScenarioJSON(serialized, 100);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.overlay.isSimulated).toBe(true);
      expect(parsed.overlay.closedEdges.has(2)).toBe(true);
      expect(parsed.overlay.closedEdges.has(5)).toBe(true);
    }

    const invalidEdge = parseAndValidateScenarioJSON(serialized, 4);
    expect(invalidEdge.ok).toBe(false);

    const invalidEvent = parseAndValidateScenarioJSON(
      JSON.stringify({
        scheduledEvents: [{ type: 'bad_type', atSeconds: 10, edgeIds: [1] }],
      })
    );
    expect(invalidEvent.ok).toBe(false);
  });
});
