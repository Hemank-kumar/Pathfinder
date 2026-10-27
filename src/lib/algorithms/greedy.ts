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

export const greedy: Algorithm = (
  grid: GridData,
  start: Point,
  end: Point,
  options: AlgorithmOptions
): AlgorithmResult => {
  const startTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const { width, height, cells } = grid;
  const size = width * height;

  const steps: Step[] = [];
  const startIndex = start.y * width + start.x;
  const endIndex = end.y * width + end.x;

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

  const parents = new Int32Array(size);
  parents.fill(-1);

  const distances = new Float32Array(size);
  distances.fill(Infinity);
  distances[startIndex] = 0;

  const visited = new Uint8Array(size);

  const heuristicFn = getHeuristic(options.heuristic, options.allowDiagonal);

  const pq = new PriorityQueue<number>();
  pq.push(startIndex, heuristicFn(start, end));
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
    if (visited[currentIdx] === 1) continue;
    visited[currentIdx] = 1;
    visitedCount++;

    const currX = currentIdx % width;
    const currY = Math.floor(currentIdx / width);

    steps.push({ type: 'visit', x: currX, y: currY });

    if (currentIdx === endIndex) {
      found = true;
      break;
    }

    const currentDist = distances[currentIdx];

    for (let i = 0; i < dx.length; i++) {
      const nextX = currX + dx[i];
      const nextY = currY + dy[i];

      if (nextX < 0 || nextX >= width || nextY < 0 || nextY >= height) continue;

      const nextIdx = nextY * width + nextX;
      if (cells[nextIdx] === 1 || visited[nextIdx] === 1) continue;

      // Disallow diagonal squeeze if both adjacent orthogonal cells are walls
      if (dx[i] !== 0 && dy[i] !== 0) {
        if (cells[currY * width + nextX] === 1 && cells[nextY * width + currX] === 1) {
          continue;
        }
      }

      const newDist = currentDist + moveCosts[i];
      if (newDist < distances[nextIdx]) {
        const isNewFrontier = distances[nextIdx] === Infinity;
        distances[nextIdx] = newDist;
        parents[nextIdx] = currentIdx;

        // Greedy priority: h only
        const h = heuristicFn({ x: nextX, y: nextY }, end);
        pq.push(nextIdx, h);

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
    pathLength = distances[endIndex];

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
