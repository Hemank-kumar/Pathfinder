import { mulberry32 } from '@/domain/scenario/scenarioEngine';
import {
  AlgorithmId,
  AlgorithmOptions,
  AlgorithmResult,
  DiagonalPolicy,
  GridData,
  Point,
  Step,
} from '@/lib/algorithms/types';
import { runAlgorithm } from '@/lib/algorithms';

export const MIN_GRID_DIM = 5;
export const MAX_GRID_DIM = 80;

export interface GridLabStateSnapshot {
  width: number;
  height: number;
  cells: Uint8Array;
  weights: Float32Array;
  start: Point;
  end: Point;
  waypoints: Point[];
  allowDiagonal: boolean;
  diagonalPolicy: DiagonalPolicy;
  heuristic: 'manhattan' | 'euclidean' | 'octile';
}

export interface SerializedGridLabJSON {
  version: 2;
  width: number;
  height: number;
  cells: number[];
  weights: number[];
  start: Point;
  end: Point;
  waypoints: Point[];
  allowDiagonal: boolean;
  diagonalPolicy: DiagonalPolicy;
  heuristic: 'manhattan' | 'euclidean' | 'octile';
}

export interface HeuristicComparisonRow {
  heuristic: 'manhattan' | 'euclidean' | 'octile';
  allowDiagonal: boolean;
  found: boolean;
  visitedCount: number;
  pathLength: number;
  runtimeMs: number;
}

function pointKey(p: Point): string {
  return `${p.x},${p.y}`;
}

function buildProtectedSet(protectedPts: Point[]): Set<string> {
  const s = new Set<string>();
  for (const pt of protectedPts) s.add(pointKey(pt));
  return s;
}

/**
 * Generates deterministic random wall obstacles at given density [0, 0.7].
 */
export function generateRandomObstacles(
  width: number,
  height: number,
  seed: number,
  density: number = 0.28,
  protectedPts: Point[] = []
): Uint8Array {
  const rand = mulberry32(seed);
  const protectedSet = buildProtectedSet(protectedPts);
  const cells = new Uint8Array(width * height);
  const p = Math.max(0, Math.min(0.7, density));

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (protectedSet.has(`${x},${y}`)) continue;
      if (rand() < p) cells[y * width + x] = 1;
    }
  }
  return cells;
}

/**
 * Generates a deterministic maze using Recursive Division with guaranteed passages.
 */
export function generateRecursiveDivisionMaze(
  width: number,
  height: number,
  seed: number,
  protectedPts: Point[] = []
): Uint8Array {
  const rand = mulberry32(seed);
  const cells = new Uint8Array(width * height);
  const protectedSet = buildProtectedSet(protectedPts);

  function divide(x: number, y: number, w: number, h: number) {
    if (w < 3 || h < 3) return;
    const horizontal = w < h ? true : h < w ? false : rand() < 0.5;

    if (horizontal) {
      const wallY = y + 1 + Math.floor(rand() * Math.max(1, h - 2));
      const passageX = x + Math.floor(rand() * w);
      for (let cx = x; cx < x + w; cx++) {
        if (cx !== passageX && !protectedSet.has(`${cx},${wallY}`)) {
          cells[wallY * width + cx] = 1;
        }
      }
      divide(x, y, w, wallY - y);
      divide(x, wallY + 1, w, y + h - (wallY + 1));
    } else {
      const wallX = x + 1 + Math.floor(rand() * Math.max(1, w - 2));
      const passageY = y + Math.floor(rand() * h);
      for (let cy = y; cy < y + h; cy++) {
        if (cy !== passageY && !protectedSet.has(`${wallX},${cy}`)) {
          cells[cy * width + wallX] = 1;
        }
      }
      divide(x, y, wallX - x, h);
      divide(wallX + 1, y, x + w - (wallX + 1), h);
    }
  }

  divide(0, 0, width, height);

  // Clear immediate neighborhood around protected endpoints so they never get sealed inside dead boxes
  for (const pt of protectedPts) {
    if (pt.x >= 0 && pt.x < width && pt.y >= 0 && pt.y < height) {
      cells[pt.y * width + pt.x] = 0;
    }
  }
  return cells;
}

/**
 * Generates a deterministic maze using Randomized Prim's spanning tree algorithm.
 */
export function generateRandomizedPrimsMaze(
  width: number,
  height: number,
  seed: number,
  protectedPts: Point[] = []
): Uint8Array {
  const rand = mulberry32(seed);
  const cells = new Uint8Array(width * height).fill(1);
  const protectedSet = buildProtectedSet(protectedPts);

  const startX = 1;
  const startY = 1;
  if (width < 3 || height < 3) {
    cells.fill(0);
    return cells;
  }

  cells[startY * width + startX] = 0;
  const frontier: Array<{ x: number; y: number; px: number; py: number }> = [];

  const pushFrontier = (cx: number, cy: number) => {
    const dirs = [
      [2, 0],
      [-2, 0],
      [0, 2],
      [0, -2],
    ];
    for (const [dx, dy] of dirs) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx > 0 && nx < width - 1 && ny > 0 && ny < height - 1 && cells[ny * width + nx] === 1) {
        frontier.push({ x: nx, y: ny, px: cx + dx / 2, py: cy + dy / 2 });
      }
    }
  };

  pushFrontier(startX, startY);

  while (frontier.length > 0) {
    const idx = Math.floor(rand() * frontier.length);
    const cur = frontier[idx];
    frontier[idx] = frontier[frontier.length - 1];
    frontier.pop();

    if (cells[cur.y * width + cur.x] === 1) {
      cells[cur.py * width + cur.px] = 0;
      cells[cur.y * width + cur.x] = 0;
      pushFrontier(cur.x, cur.y);
    }
  }

  // Open protected points and one adjacent cardinal neighbor so start/waypoints remain reachable
  for (const pt of protectedPts) {
    if (pt.x < 0 || pt.x >= width || pt.y < 0 || pt.y >= height) continue;
    cells[pt.y * width + pt.x] = 0;
    const adj = [
      [pt.x + 1, pt.y],
      [pt.x - 1, pt.y],
      [pt.x, pt.y + 1],
      [pt.x, pt.y - 1],
    ];
    for (const [ax, ay] of adj) {
      if (ax >= 0 && ax < width && ay >= 0 && ay < height && !protectedSet.has(`${ax},${ay}`)) {
        cells[ay * width + ax] = 0;
        break;
      }
    }
  }

  return cells;
}

/**
 * Runs a grid pathfinding algorithm across sequential waypoints [start, ...waypoints, end].
 */
export function runGridWithWaypoints(
  algorithm: AlgorithmId,
  grid: GridData,
  start: Point,
  waypoints: Point[],
  end: Point,
  options: AlgorithmOptions
): AlgorithmResult {
  const stops = [start, ...waypoints, end];
  const allSteps: Step[] = [];
  const allPath: Point[] = [];
  let totalVisited = 0;
  let totalCost = 0;
  let totalRuntime = 0;

  for (let i = 0; i < stops.length - 1; i++) {
    const legStart = stops[i];
    const legEnd = stops[i + 1];
    const res = runAlgorithm(algorithm, grid, legStart, legEnd, options);

    totalVisited += res.visitedCount;
    totalRuntime += res.runtimeMs;
    for (const s of res.steps) allSteps.push(s);

    if (!res.found) {
      return {
        steps: allSteps,
        path: [],
        found: false,
        visitedCount: totalVisited,
        pathLength: 0,
        runtimeMs: totalRuntime,
      };
    }

    totalCost += res.pathLength;
    for (let k = i === 0 ? 0 : 1; k < res.path.length; k++) {
      allPath.push(res.path[k]);
    }
  }

  return {
    steps: allSteps,
    path: allPath,
    found: true,
    visitedCount: totalVisited,
    pathLength: totalCost,
    runtimeMs: totalRuntime,
  };
}

/**
 * Compares how heuristic functions and 4-dir vs 8-dir rules affect search behavior on the active grid.
 */
export function compareGridHeuristics(
  grid: GridData,
  start: Point,
  end: Point,
  algorithm: AlgorithmId = 'astar'
): HeuristicComparisonRow[] {
  const combos: Array<{ heuristic: 'manhattan' | 'euclidean' | 'octile'; allowDiagonal: boolean }> = [
    { heuristic: 'manhattan', allowDiagonal: false },
    { heuristic: 'euclidean', allowDiagonal: false },
    { heuristic: 'octile', allowDiagonal: true },
    { heuristic: 'euclidean', allowDiagonal: true },
  ];

  // For unweighted BFS/Dijkstra or JPS skip invalid combos gracefully
  const effectiveAlgo =
    algorithm === 'astar' || algorithm === 'weighted_astar' || algorithm === 'greedy'
      ? algorithm
      : 'astar';

  return combos.map(({ heuristic, allowDiagonal }) => {
    const res = runAlgorithm(effectiveAlgo, grid, start, end, {
      allowDiagonal,
      heuristic,
      recordingLevel: 'none',
    });
    return {
      heuristic,
      allowDiagonal,
      found: res.found,
      visitedCount: res.visitedCount,
      pathLength: res.pathLength,
      runtimeMs: res.runtimeMs,
    };
  });
}

export function exportGridLabJSON(snapshot: GridLabStateSnapshot): string {
  const payload: SerializedGridLabJSON = {
    version: 2,
    width: snapshot.width,
    height: snapshot.height,
    cells: Array.from(snapshot.cells),
    weights: Array.from(snapshot.weights),
    start: snapshot.start,
    end: snapshot.end,
    waypoints: snapshot.waypoints,
    allowDiagonal: snapshot.allowDiagonal,
    diagonalPolicy: snapshot.diagonalPolicy,
    heuristic: snapshot.heuristic,
  };
  return JSON.stringify(payload, null, 2);
}

export function parseAndValidateGridLabJSON(
  rawJson: string
): { ok: true; state: GridLabStateSnapshot } | { ok: false; error: string } {
  if (!rawJson || rawJson.length > 2_000_000) {
    return { ok: false, error: 'Grid JSON exceeds maximum allowed size (2 MB) or is empty.' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { ok: false, error: 'Invalid JSON syntax.' };
  }

  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, error: 'Grid payload must be a JSON object.' };
  }

  const obj = parsed as Record<string, unknown>;
  const width = obj.width;
  const height = obj.height;

  if (
    typeof width !== 'number' ||
    typeof height !== 'number' ||
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < MIN_GRID_DIM ||
    width > MAX_GRID_DIM ||
    height < MIN_GRID_DIM ||
    height > MAX_GRID_DIM
  ) {
    return {
      ok: false,
      error: `Grid dimensions must be integers between ${MIN_GRID_DIM} and ${MAX_GRID_DIM}.`,
    };
  }

  const expectedLen = width * height;
  if (!Array.isArray(obj.cells) || obj.cells.length !== expectedLen) {
    return { ok: false, error: `cells must be an array of length ${expectedLen}.` };
  }

  const cells = new Uint8Array(expectedLen);
  for (let i = 0; i < expectedLen; i++) {
    const v = obj.cells[i];
    if (v !== 0 && v !== 1) {
      return { ok: false, error: `Invalid cell value at index ${i}; expected 0 or 1.` };
    }
    cells[i] = v;
  }

  const weights = new Float32Array(expectedLen).fill(1);
  if (obj.weights !== undefined) {
    if (!Array.isArray(obj.weights) || obj.weights.length !== expectedLen) {
      return { ok: false, error: `weights must match grid length (${expectedLen}).` };
    }
    for (let i = 0; i < expectedLen; i++) {
      const w = obj.weights[i];
      if (typeof w !== 'number' || !Number.isFinite(w) || w <= 0 || w > 100) {
        return { ok: false, error: `Invalid terrain weight at index ${i} (must be in (0, 100]).` };
      }
      weights[i] = w;
    }
  }

  const validatePt = (p: unknown, label: string): Point | string => {
    if (!p || typeof p !== 'object') return `${label} must be an {x, y} point.`;
    const px = (p as Record<string, unknown>).x;
    const py = (p as Record<string, unknown>).y;
    if (
      typeof px !== 'number' ||
      typeof py !== 'number' ||
      !Number.isInteger(px) ||
      !Number.isInteger(py) ||
      px < 0 ||
      px >= width ||
      py < 0 ||
      py >= height
    ) {
      return `${label} coordinates out of grid bounds.`;
    }
    return { x: px, y: py };
  };

  const startRes = validatePt(obj.start, 'start');
  if (typeof startRes === 'string') return { ok: false, error: startRes };
  const endRes = validatePt(obj.end, 'end');
  if (typeof endRes === 'string') return { ok: false, error: endRes };

  const waypoints: Point[] = [];
  if (obj.waypoints !== undefined) {
    if (!Array.isArray(obj.waypoints) || obj.waypoints.length > 15) {
      return { ok: false, error: 'waypoints must be an array with at most 15 points.' };
    }
    for (let i = 0; i < obj.waypoints.length; i++) {
      const wp = validatePt(obj.waypoints[i], `waypoints[${i}]`);
      if (typeof wp === 'string') return { ok: false, error: wp };
      waypoints.push(wp);
    }
  }

  const diagonalPolicy: DiagonalPolicy =
    obj.diagonalPolicy === 'no_corner_cutting' ? 'no_corner_cutting' : 'allow_single_corner';
  const heuristic =
    obj.heuristic === 'manhattan' || obj.heuristic === 'euclidean' || obj.heuristic === 'octile'
      ? obj.heuristic
      : 'octile';

  return {
    ok: true,
    state: {
      width,
      height,
      cells,
      weights,
      start: startRes,
      end: endRes,
      waypoints,
      allowDiagonal: Boolean(obj.allowDiagonal ?? true),
      diagonalPolicy,
      heuristic,
    },
  };
}
