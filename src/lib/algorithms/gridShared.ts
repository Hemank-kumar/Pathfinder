import {
  AlgorithmOptions,
  AlgorithmResult,
  DiagonalPolicy,
  GridData,
  Point,
  Step,
} from './types';

const SQRT_2 = Math.SQRT2;

const ORTHO_DX = [0, 1, 0, -1] as const;
const ORTHO_DY = [-1, 0, 1, 0] as const;
const ORTHO_COSTS = [1, 1, 1, 1] as const;

const DIAG_DX = [0, 1, 0, -1, 1, 1, -1, -1] as const;
const DIAG_DY = [-1, 0, 1, 0, -1, 1, 1, -1] as const;
const DIAG_COSTS = [1, 1, 1, 1, SQRT_2, SQRT_2, SQRT_2, SQRT_2] as const;

export function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

export function getGridMovement(allowDiagonal: boolean): {
  dx: readonly number[];
  dy: readonly number[];
  moveCosts: readonly number[];
} {
  return allowDiagonal
    ? { dx: DIAG_DX, dy: DIAG_DY, moveCosts: DIAG_COSTS }
    : { dx: ORTHO_DX, dy: ORTHO_DY, moveCosts: ORTHO_COSTS };
}

export function isValidGridInput(
  grid: GridData,
  start: Point,
  end: Point
): boolean {
  const { width, height, cells, weights } = grid;
  if (
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return false;
  }

  const size = width * height;
  if (!Number.isSafeInteger(size) || size > cells.length) {
    return false;
  }

  if (weights && weights.length < size) {
    return false;
  }

  if (
    !Number.isFinite(start.x) ||
    !Number.isFinite(start.y) ||
    !Number.isFinite(end.x) ||
    !Number.isFinite(end.y) ||
    !Number.isInteger(start.x) ||
    !Number.isInteger(start.y) ||
    !Number.isInteger(end.x) ||
    !Number.isInteger(end.y) ||
    start.x < 0 ||
    start.x >= width ||
    start.y < 0 ||
    start.y >= height ||
    end.x < 0 ||
    end.x >= width ||
    end.y < 0 ||
    end.y >= height
  ) {
    return false;
  }

  const startIndex = start.y * width + start.x;
  const endIndex = end.y * width + end.x;
  if (cells[startIndex] === 1 || cells[endIndex] === 1) {
    return false;
  }

  if (weights) {
    const sw = weights[startIndex];
    const ew = weights[endIndex];
    if (!Number.isFinite(sw) || sw <= 0 || !Number.isFinite(ew) || ew <= 0) {
      return false;
    }
  }

  return true;
}

export function emptyGridResult(runtimeMs: number = 0): AlgorithmResult {
  return {
    steps: [],
    path: [],
    found: false,
    visitedCount: 0,
    pathLength: 0,
    runtimeMs,
  };
}

export function trivialGridResult(point: Point, startTime: number): AlgorithmResult {
  const pt = { x: point.x, y: point.y };
  return {
    steps: [
      { type: 'visit', x: pt.x, y: pt.y },
      { type: 'path', x: pt.x, y: pt.y },
    ],
    path: [pt],
    found: true,
    visitedCount: 1,
    pathLength: 0,
    runtimeMs: nowMs() - startTime,
  };
}

export function isDiagonalBlocked(
  cells: Uint8Array,
  width: number,
  currX: number,
  currY: number,
  nextX: number,
  nextY: number,
  policy: DiagonalPolicy = 'allow_single_corner'
): boolean {
  const wallX = cells[currY * width + nextX] === 1;
  const wallY = cells[nextY * width + currX] === 1;
  return policy === 'no_corner_cutting' ? wallX || wallY : wallX && wallY;
}

export function resolveCellWeight(
  weights: Float32Array | undefined,
  idx: number
): number | null {
  if (!weights) return 1.0;
  const w = weights[idx];
  if (!Number.isFinite(w) || w <= 0) return null;
  return w;
}

export function reconstructGridPath(
  parents: Int32Array,
  endIndex: number,
  width: number,
  steps: Step[],
  recordSteps: boolean = true
): Point[] {
  const path: Point[] = [];
  let curr = endIndex;
  while (curr !== -1) {
    path.push({
      x: curr % width,
      y: Math.floor(curr / width),
    });
    curr = parents[curr];
  }
  path.reverse();

  if (recordSteps) {
    for (const pt of path) {
      steps.push({ type: 'path', x: pt.x, y: pt.y });
    }
  }
  return path;
}

export function getDiagonalPolicy(options: AlgorithmOptions): DiagonalPolicy {
  return options.diagonalPolicy ?? 'allow_single_corner';
}

export const PRIORITY_TIE_EPSILON = 1e-11;

/**
 * Floating-point-tolerant lexicographic heap comparator:
 * compares primary priority (f or g), breaks near-ties by secondary tieBreak (h),
 * and falls back to deterministic node index.
 */
export function compareHeapPriority(
  a: { item: number; priority: number; tieBreak: number },
  b: { item: number; priority: number; tieBreak: number }
): number {
  const scaleP = Math.max(1, Math.abs(a.priority), Math.abs(b.priority));
  if (Math.abs(a.priority - b.priority) > PRIORITY_TIE_EPSILON * scaleP) {
    return a.priority - b.priority;
  }
  const scaleT = Math.max(1, Math.abs(a.tieBreak), Math.abs(b.tieBreak));
  if (Math.abs(a.tieBreak - b.tieBreak) > PRIORITY_TIE_EPSILON * scaleT) {
    return a.tieBreak - b.tieBreak;
  }
  return a.item - b.item;
}

/**
 * Returns the smallest positive finite walkable cell weight so scaled heuristics remain admissible
 * even when every walkable cell has weight > 1 or < 1.
 */
export function getMinWalkableWeight(
  cells: Uint8Array,
  weights?: Float32Array
): number {
  if (!weights || weights.length !== cells.length) return 1.0;
  let minW = Infinity;
  for (let i = 0; i < cells.length; i++) {
    if (cells[i] === 1) continue;
    const w = weights[i];
    if (Number.isFinite(w) && w > 0 && w < minW) {
      minW = w;
    }
  }
  return Number.isFinite(minW) ? minW : 1.0;
}

/**
 * Ensures admissible grid heuristics: Manhattan for 4-dir, Octile for 8-dir (or Euclidean if requested).
 */
export function resolveAdmissibleGridHeuristic(
  heuristic: AlgorithmOptions['heuristic'],
  allowDiagonal: boolean
): 'manhattan' | 'euclidean' | 'octile' {
  if (heuristic === 'euclidean') return 'euclidean';
  return allowDiagonal ? 'octile' : 'manhattan';
}
