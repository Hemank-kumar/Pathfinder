import {
  Algorithm,
  AlgorithmOptions,
  AlgorithmResult,
  GridData,
  Point,
  Step,
} from './types';
import { PriorityQueue } from '@/lib/utils/priorityQueue';
import { getHeuristic } from '@/lib/utils/heuristics';

const SQRT_2 = Math.SQRT2;

export const astar: Algorithm = (
  grid: GridData,
  start: Point,
  end: Point,
  options: AlgorithmOptions
): AlgorithmResult => {
  const startTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const { width, height, cells, weights } = grid;
  const size = width * height;

  const steps: Step[] = [];
  const startIndex = start.y * width + start.x;
  const endIndex = end.y * width + end.x;

  // Edge cases: out of bounds or wall
  if (
    start.x < 0 ||
    start.x >= width ||
    start.y < 0 ||
    start.y >= height ||
    end.x < 0 ||
    end.x >= width ||
    end.y < 0 ||
    end.y >= height ||
    cells[startIndex] === 1 ||
    cells[endIndex] === 1
  ) {
    return {
      steps: [],
      path: [],
      found: false,
      visitedCount: 0,
      pathLength: 0,
      runtimeMs: 0,
    };
  }

  // Edge case: start equals end
  if (startIndex === endIndex) {
    const endPoint = { x: start.x, y: start.y };
    steps.push({ type: 'visit', x: start.x, y: start.y });
    steps.push({ type: 'path', x: start.x, y: start.y });
    return {
      steps,
      path: [endPoint],
      found: true,
      visitedCount: 1,
      pathLength: 0,
      runtimeMs: (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startTime,
    };
  }

  // Flat typed arrays
  const gScores = new Float32Array(size);
  gScores.fill(Infinity);
  gScores[startIndex] = 0;

  const parents = new Int32Array(size);
  parents.fill(-1);

  const closed = new Uint8Array(size);

  const heuristicFn = getHeuristic(options.heuristic, options.allowDiagonal);
  const startH = heuristicFn(start, end);

  const pq = new PriorityQueue<number>();
  // Tie-breaking by lower h: priority = (g + h) + h * 0.0001
  pq.push(startIndex, startH + startH * 0.0001);
  steps.push({ type: 'frontier', x: start.x, y: start.y });

  const allowDiagonal = options.allowDiagonal;
  const dx = allowDiagonal
    ? [0, 1, 0, -1, 1, 1, -1, -1]
    : [0, 1, 0, -1];
  const dy = allowDiagonal
    ? [-1, 0, 1, 0, -1, 1, 1, -1]
    : [-1, 0, 1, 0];
  const moveCosts = allowDiagonal
    ? [1, 1, 1, 1, SQRT_2, SQRT_2, SQRT_2, SQRT_2]
    : [1, 1, 1, 1];

  let found = false;
  let visitedCount = 0;

  while (!pq.isEmpty()) {
    const currentIdx = pq.pop()!;
    if (closed[currentIdx] === 1) continue;
    closed[currentIdx] = 1;
    visitedCount++;

    const currX = currentIdx % width;
    const currY = Math.floor(currentIdx / width);

    steps.push({ type: 'visit', x: currX, y: currY });

    if (currentIdx === endIndex) {
      found = true;
      break;
    }

    const currentG = gScores[currentIdx];

    for (let i = 0; i < dx.length; i++) {
      const nextX = currX + dx[i];
      const nextY = currY + dy[i];

      if (nextX < 0 || nextX >= width || nextY < 0 || nextY >= height) continue;

      const nextIdx = nextY * width + nextX;
      if (cells[nextIdx] === 1 || closed[nextIdx] === 1) continue;

      // Disallow diagonal squeeze if both adjacent orthogonal cells are walls
      if (dx[i] !== 0 && dy[i] !== 0) {
        if (cells[currY * width + nextX] === 1 && cells[nextY * width + currX] === 1) {
          continue;
        }
      }

      const weightMultiplier = weights ? weights[nextIdx] : 1.0;
      const stepCost = moveCosts[i] * (weightMultiplier > 0 ? weightMultiplier : 1.0);
      const tentativeG = currentG + stepCost;

      if (tentativeG < gScores[nextIdx]) {
        const isNewFrontier = gScores[nextIdx] === Infinity;
        gScores[nextIdx] = tentativeG;
        parents[nextIdx] = currentIdx;

        const h = heuristicFn({ x: nextX, y: nextY }, end);
        const f = tentativeG + h;
        // Tie-break favoring lower h
        pq.push(nextIdx, f + h * 0.0001);

        if (isNewFrontier) {
          steps.push({ type: 'frontier', x: nextX, y: nextY });
        }
      }
    }
  }

  const path: Point[] = [];
  let pathLength = 0;

  if (found) {
    let curr = endIndex;
    while (curr !== -1) {
      path.push({
        x: curr % width,
        y: Math.floor(curr / width),
      });
      curr = parents[curr];
    }
    path.reverse();
    pathLength = gScores[endIndex];

    for (const pt of path) {
      steps.push({ type: 'path', x: pt.x, y: pt.y });
    }
  }

  const runtimeMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startTime;

  return {
    steps,
    path,
    found,
    visitedCount,
    pathLength,
    runtimeMs,
  };
};
