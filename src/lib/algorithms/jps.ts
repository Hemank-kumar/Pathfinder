import {
  Algorithm,
  AlgorithmOptions,
  AlgorithmResult,
  DiagonalPolicy,
  GridData,
  Point,
  Step,
} from './types';
import { PriorityQueue } from '@/lib/utils/priorityQueue';
import { octile } from '@/lib/utils/heuristics';
import {
  emptyGridResult,
  getDiagonalPolicy,
  isDiagonalBlocked,
  isValidGridInput,
  nowMs,
  trivialGridResult,
} from './gridShared';

const SQRT_2 = Math.SQRT2;

/**
 * Jump Point Search (JPS) for uniform-cost 8-directional unweighted grids.
 * Rejects weighted terrain or 4-directional mode rather than silently altering semantics.
 */
export const jps: Algorithm = (
  grid: GridData,
  start: Point,
  end: Point,
  options: AlgorithmOptions
): AlgorithmResult => {
  const startTime = nowMs();

  if (!options.allowDiagonal) {
    throw new Error('Jump Point Search requires 8-directional diagonal movement (allowDiagonal: true).');
  }
  if (grid.weights) {
    throw new Error('Jump Point Search only supports uniform-cost unweighted grids (weights are unsupported).');
  }
  if (!isValidGridInput(grid, start, end)) {
    return emptyGridResult(0);
  }

  const { width, height, cells } = grid;
  const size = width * height;
  const startIndex = start.y * width + start.x;
  const endIndex = end.y * width + end.x;

  if (startIndex === endIndex) {
    return trivialGridResult(start, startTime);
  }

  const diagonalPolicy: DiagonalPolicy = getDiagonalPolicy(options);
  const recordFull = (options.recordingLevel ?? 'full') === 'full';
  const recordVisits = (options.recordingLevel ?? 'full') !== 'none';
  const steps: Step[] = [];

  const isWalkable = (x: number, y: number): boolean =>
    x >= 0 && x < width && y >= 0 && y < height && cells[y * width + x] === 0;

  const canStep = (cx: number, cy: number, dx: number, dy: number): boolean => {
    const nx = cx + dx;
    const ny = cy + dy;
    if (!isWalkable(nx, ny)) return false;
    if (dx !== 0 && dy !== 0) {
      return !isDiagonalBlocked(cells, width, cx, cy, nx, ny, diagonalPolicy);
    }
    return true;
  };

  const getSuccessors = (x: number, y: number, parentIdx: number): [number, number][] => {
    if (parentIdx === -1) {
      const dirs: [number, number][] = [];
      for (const [dx, dy] of [
        [0, -1],
        [1, 0],
        [0, 1],
        [-1, 0],
        [1, -1],
        [1, 1],
        [-1, 1],
        [-1, -1],
      ] as const) {
        if (canStep(x, y, dx, dy)) dirs.push([dx, dy]);
      }
      return dirs;
    }

    const px = parentIdx % width;
    const py = Math.floor(parentIdx / width);
    const dx = Math.sign(x - px);
    const dy = Math.sign(y - py);
    const dirs: [number, number][] = [];

    if (dx !== 0 && dy !== 0) {
      // Diagonal move: natural neighbors
      if (isWalkable(x, y + dy)) dirs.push([0, dy]);
      if (isWalkable(x + dx, y)) dirs.push([dx, 0]);
      if (canStep(x, y, dx, dy)) dirs.push([dx, dy]);

      if (diagonalPolicy === 'allow_single_corner') {
        if (!isWalkable(x - dx, y) && canStep(x, y, -dx, dy)) {
          dirs.push([-dx, dy]);
        }
        if (!isWalkable(x, y - dy) && canStep(x, y, dx, -dy)) {
          dirs.push([dx, -dy]);
        }
      }
    } else if (dx !== 0) {
      // Horizontal move
      if (isWalkable(x + dx, y)) dirs.push([dx, 0]);

      if (diagonalPolicy === 'no_corner_cutting') {
        if (!isWalkable(x - dx, y + 1) && isWalkable(x, y + 1)) {
          dirs.push([0, 1]);
          if (isWalkable(x + dx, y) && isWalkable(x + dx, y + 1)) dirs.push([dx, 1]);
        }
        if (!isWalkable(x - dx, y - 1) && isWalkable(x, y - 1)) {
          dirs.push([0, -1]);
          if (isWalkable(x + dx, y) && isWalkable(x + dx, y - 1)) dirs.push([dx, -1]);
        }
      } else {
        if (!isWalkable(x, y + 1) && canStep(x, y, dx, 1)) dirs.push([dx, 1]);
        if (!isWalkable(x, y - 1) && canStep(x, y, dx, -1)) dirs.push([dx, -1]);
      }
    } else if (dy !== 0) {
      // Vertical move
      if (isWalkable(x, y + dy)) dirs.push([0, dy]);

      if (diagonalPolicy === 'no_corner_cutting') {
        if (!isWalkable(x + 1, y - dy) && isWalkable(x + 1, y)) {
          dirs.push([1, 0]);
          if (isWalkable(x, y + dy) && isWalkable(x + 1, y + dy)) dirs.push([1, dy]);
        }
        if (!isWalkable(x - 1, y - dy) && isWalkable(x - 1, y)) {
          dirs.push([-1, 0]);
          if (isWalkable(x, y + dy) && isWalkable(x - 1, y + dy)) dirs.push([-1, dy]);
        }
      } else {
        if (!isWalkable(x + 1, y) && canStep(x, y, 1, dy)) dirs.push([1, dy]);
        if (!isWalkable(x - 1, y) && canStep(x, y, -1, dy)) dirs.push([-1, dy]);
      }
    }

    return dirs;
  };

  // Iterative jump helper to avoid call-stack overflow on large open grids
  const jump = (startX: number, startY: number, dx: number, dy: number): Point | null => {
    let cx = startX;
    let cy = startY;

    while (true) {
      if (!canStep(cx, cy, dx, dy)) return null;
      const nx = cx + dx;
      const ny = cy + dy;

      if (nx === end.x && ny === end.y) {
        return { x: nx, y: ny };
      }

      if (dx !== 0 && dy !== 0) {
        if (diagonalPolicy === 'allow_single_corner') {
          if (
            (!isWalkable(nx - dx, ny) && canStep(nx, ny, -dx, dy)) ||
            (!isWalkable(nx, ny - dy) && canStep(nx, ny, dx, -dy))
          ) {
            return { x: nx, y: ny };
          }
        }
        // Check orthogonal projections from diagonal jump
        if (jumpStraight(nx, ny, dx, 0) !== null || jumpStraight(nx, ny, 0, dy) !== null) {
          return { x: nx, y: ny };
        }
      } else {
        if (hasStraightForcedNeighbor(nx, ny, dx, dy)) {
          return { x: nx, y: ny };
        }
      }

      cx = nx;
      cy = ny;
    }
  };

  const hasStraightForcedNeighbor = (nx: number, ny: number, dx: number, dy: number): boolean => {
    if (dx !== 0) {
      if (diagonalPolicy === 'no_corner_cutting') {
        return (
          (!isWalkable(nx - dx, ny + 1) && isWalkable(nx, ny + 1)) ||
          (!isWalkable(nx - dx, ny - 1) && isWalkable(nx, ny - 1))
        );
      }
      return (
        (!isWalkable(nx, ny + 1) && canStep(nx, ny, dx, 1)) ||
        (!isWalkable(nx, ny - 1) && canStep(nx, ny, dx, -1))
      );
    }
    if (diagonalPolicy === 'no_corner_cutting') {
      return (
        (!isWalkable(nx + 1, ny - dy) && isWalkable(nx + 1, ny)) ||
        (!isWalkable(nx - 1, ny - dy) && isWalkable(nx - 1, ny))
      );
    }
    return (
      (!isWalkable(nx + 1, ny) && canStep(nx, ny, 1, dy)) ||
      (!isWalkable(nx - 1, ny) && canStep(nx, ny, -1, dy))
    );
  };

  const jumpStraight = (startX: number, startY: number, dx: number, dy: number): Point | null => {
    let cx = startX;
    let cy = startY;
    while (true) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (!isWalkable(nx, ny)) return null;
      if (nx === end.x && ny === end.y) return { x: nx, y: ny };
      if (hasStraightForcedNeighbor(nx, ny, dx, dy)) return { x: nx, y: ny };
      cx = nx;
      cy = ny;
    }
  };

  const gScores = new Float64Array(size).fill(Infinity);
  const parents = new Int32Array(size).fill(-1);
  const closed = new Uint8Array(size);

  const pq = new PriorityQueue<number>((a, b) => {
    if (a.priority !== b.priority) return a.priority - b.priority;
    if (a.tieBreak !== b.tieBreak) return a.tieBreak - b.tieBreak;
    return a.item - b.item;
  });

  const startH = octile(start, end);
  gScores[startIndex] = 0;
  pq.push(startIndex, startH, startH);
  if (recordFull) steps.push({ type: 'frontier', x: start.x, y: start.y });

  let found = false;
  let visitedCount = 0;

  while (!pq.isEmpty()) {
    const currentIdx = pq.pop()!;
    if (closed[currentIdx]) continue;
    closed[currentIdx] = 1;
    visitedCount++;

    const cx = currentIdx % width;
    const cy = Math.floor(currentIdx / width);
    if (recordVisits) steps.push({ type: 'visit', x: cx, y: cy });

    if (currentIdx === endIndex) {
      found = true;
      break;
    }

    const dirs = getSuccessors(cx, cy, parents[currentIdx]);
    for (let i = 0; i < dirs.length; i++) {
      const [dx, dy] = dirs[i];
      const jp = jump(cx, cy, dx, dy);
      if (!jp) continue;

      const jpIdx = jp.y * width + jp.x;
      if (closed[jpIdx]) continue;

      const distSteps = Math.max(Math.abs(jp.x - cx), Math.abs(jp.y - cy));
      const moveDist = dx !== 0 && dy !== 0 ? distSteps * SQRT_2 : distSteps;
      const tentativeG = gScores[currentIdx] + moveDist;

      if (tentativeG < gScores[jpIdx]) {
        const isNew = gScores[jpIdx] === Infinity;
        gScores[jpIdx] = tentativeG;
        parents[jpIdx] = currentIdx;
        const h = octile(jp, end);
        pq.push(jpIdx, tentativeG + h, h);
        if (isNew && recordFull) steps.push({ type: 'frontier', x: jp.x, y: jp.y });
      }
    }
  }

  if (!found) {
    return {
      steps,
      path: [],
      found: false,
      visitedCount,
      pathLength: 0,
      runtimeMs: nowMs() - startTime,
    };
  }

  // Reconstruct jump points, then expand cell-by-cell along each straight/diagonal jump
  const jumpPoints: Point[] = [];
  let curr = endIndex;
  while (curr !== -1) {
    jumpPoints.push({ x: curr % width, y: Math.floor(curr / width) });
    curr = parents[curr];
  }
  jumpPoints.reverse();

  const path: Point[] = [jumpPoints[0]];
  for (let i = 1; i < jumpPoints.length; i++) {
    const prev = jumpPoints[i - 1];
    const target = jumpPoints[i];
    const sx = Math.sign(target.x - prev.x);
    const sy = Math.sign(target.y - prev.y);
    let x = prev.x;
    let y = prev.y;
    while (x !== target.x || y !== target.y) {
      x += sx;
      y += sy;
      path.push({ x, y });
    }
  }

  if (recordVisits) {
    for (const pt of path) {
      steps.push({ type: 'path', x: pt.x, y: pt.y });
    }
  }

  return {
    steps,
    path,
    found: true,
    visitedCount,
    pathLength: gScores[endIndex],
    runtimeMs: nowMs() - startTime,
  };
};
