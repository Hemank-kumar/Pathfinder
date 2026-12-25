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
import {
  emptyGridResult,
  getDiagonalPolicy,
  getGridMovement,
  isDiagonalBlocked,
  isValidGridInput,
  nowMs,
  reconstructGridPath,
  resolveCellWeight,
  trivialGridResult,
} from './gridShared';

export const astar: Algorithm = (
  grid: GridData,
  start: Point,
  end: Point,
  options: AlgorithmOptions
): AlgorithmResult => {
  const startTime = nowMs();
  if (!isValidGridInput(grid, start, end)) {
    return emptyGridResult(0);
  }

  const { width, height, cells, weights } = grid;
  const size = width * height;
  const startIndex = start.y * width + start.x;
  const endIndex = end.y * width + end.x;

  if (startIndex === endIndex) {
    return trivialGridResult(start, startTime);
  }

  // Scale heuristic by minimum positive terrain multiplier (< 1) to preserve admissibility.
  let heuristicScale = 1.0;
  if (weights) {
    let minW = 1.0;
    for (let i = 0; i < size; i++) {
      const w = weights[i];
      if (Number.isFinite(w) && w > 0 && w < minW) {
        minW = w;
      }
    }
    heuristicScale = minW;
  }

  const steps: Step[] = [];
  const recordFull = (options.recordingLevel ?? 'full') === 'full';
  const recordVisits = (options.recordingLevel ?? 'full') !== 'none';
  const gScores = new Float64Array(size);
  gScores.fill(Infinity);
  gScores[startIndex] = 0;

  const parents = new Int32Array(size);
  parents.fill(-1);

  const closed = new Uint8Array(size);
  const heuristicFn = getHeuristic(options.heuristic, options.allowDiagonal);
  const startH = heuristicFn(start, end) * heuristicScale;

  // Lexicographic comparison: f-score, then h-score, then deterministic node index
  const pq = new PriorityQueue<number>((a, b) => {
    if (a.priority !== b.priority) return a.priority - b.priority;
    if (a.tieBreak !== b.tieBreak) return a.tieBreak - b.tieBreak;
    return a.item - b.item;
  });
  pq.push(startIndex, startH, startH);
  if (recordFull) steps.push({ type: 'frontier', x: start.x, y: start.y });

  const { dx, dy, moveCosts } = getGridMovement(options.allowDiagonal);
  const diagonalPolicy = getDiagonalPolicy(options);

  let found = false;
  let visitedCount = 0;

  while (!pq.isEmpty()) {
    const currentIdx = pq.pop()!;
    if (closed[currentIdx] === 1) continue;
    closed[currentIdx] = 1;
    visitedCount++;

    const currX = currentIdx % width;
    const currY = Math.floor(currentIdx / width);
    if (recordVisits) steps.push({ type: 'visit', x: currX, y: currY });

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

      if (
        dx[i] !== 0 &&
        dy[i] !== 0 &&
        isDiagonalBlocked(cells, width, currX, currY, nextX, nextY, diagonalPolicy)
      ) {
        continue;
      }

      const weightMultiplier = resolveCellWeight(weights, nextIdx);
      if (weightMultiplier === null) continue;

      const tentativeG = currentG + moveCosts[i] * weightMultiplier;
      if (tentativeG < gScores[nextIdx]) {
        const isNewFrontier = gScores[nextIdx] === Infinity;
        gScores[nextIdx] = tentativeG;
        parents[nextIdx] = currentIdx;

        const h = heuristicFn({ x: nextX, y: nextY }, end) * heuristicScale;
        const f = tentativeG + h;
        pq.push(nextIdx, f, h);

        if (isNewFrontier && recordFull) {
          steps.push({ type: 'frontier', x: nextX, y: nextY });
        }
      }
    }
  }

  const path = found ? reconstructGridPath(parents, endIndex, width, steps, recordVisits) : [];
  const pathLength = found ? gScores[endIndex] : 0;

  return {
    steps,
    path,
    found,
    visitedCount,
    pathLength,
    runtimeMs: nowMs() - startTime,
  };
};
