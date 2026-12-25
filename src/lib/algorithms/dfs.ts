import {
  Algorithm,
  AlgorithmOptions,
  AlgorithmResult,
  GridData,
  Point,
  Step,
} from './types';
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

export const dfs: Algorithm = (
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

  const steps: Step[] = [];
  const recordFull = (options.recordingLevel ?? 'full') === 'full';
  const recordVisits = (options.recordingLevel ?? 'full') !== 'none';
  const parents = new Int32Array(size);
  parents.fill(-1);

  const distances = new Float64Array(size);
  distances.fill(Infinity);
  distances[startIndex] = 0;

  const visited = new Uint8Array(size);
  const discovered = new Uint8Array(size);
  discovered[startIndex] = 1;

  const stack: number[] = [startIndex];
  if (recordFull) steps.push({ type: 'frontier', x: start.x, y: start.y });

  const { dx, dy, moveCosts } = getGridMovement(options.allowDiagonal);
  const diagonalPolicy = getDiagonalPolicy(options);

  let found = false;
  let visitedCount = 0;

  while (stack.length > 0) {
    const currentIdx = stack.pop()!;
    if (visited[currentIdx] === 1) continue;
    visited[currentIdx] = 1;
    visitedCount++;

    const currX = currentIdx % width;
    const currY = Math.floor(currentIdx / width);
    if (recordVisits) steps.push({ type: 'visit', x: currX, y: currY });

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
      if (cells[nextIdx] === 1 || visited[nextIdx] === 1 || discovered[nextIdx] === 1) {
        continue;
      }

      if (
        dx[i] !== 0 &&
        dy[i] !== 0 &&
        isDiagonalBlocked(cells, width, currX, currY, nextX, nextY, diagonalPolicy)
      ) {
        continue;
      }

      const weightMultiplier = resolveCellWeight(weights, nextIdx);
      if (weightMultiplier === null) continue;

      discovered[nextIdx] = 1;
      parents[nextIdx] = currentIdx;
      distances[nextIdx] = currentDist + moveCosts[i] * weightMultiplier;
      stack.push(nextIdx);
      if (recordFull) steps.push({ type: 'frontier', x: nextX, y: nextY });
    }
  }

  const path = found ? reconstructGridPath(parents, endIndex, width, steps, recordVisits) : [];
  const pathLength = found ? distances[endIndex] : 0;

  return {
    steps,
    path,
    found,
    visitedCount,
    pathLength,
    runtimeMs: nowMs() - startTime,
  };
};
