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
  resolveCellWeight,
  trivialGridResult,
} from './gridShared';

export const bidirectionalBfs: Algorithm = (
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

  const parentF = new Int32Array(size).fill(-1);
  const parentB = new Int32Array(size).fill(-1);
  const visitedF = new Uint8Array(size);
  const visitedB = new Uint8Array(size);

  let frontierF: number[] = [startIndex];
  let frontierB: number[] = [endIndex];
  visitedF[startIndex] = 1;
  visitedB[endIndex] = 1;

  if (recordFull) {
    steps.push({ type: 'frontier', x: start.x, y: start.y });
    steps.push({ type: 'frontier', x: end.x, y: end.y });
  }

  const { dx, dy, moveCosts } = getGridMovement(options.allowDiagonal);
  const diagonalPolicy = getDiagonalPolicy(options);

  let visitedCount = 0;
  let meetNode = -1;

  while (frontierF.length > 0 && frontierB.length > 0 && meetNode === -1) {
    // Expand the smaller frontier layer-by-layer for exact hop-count optimality
    const expandForward = frontierF.length <= frontierB.length;
    const currentLayer = expandForward ? frontierF : frontierB;
    const nextLayer: number[] = [];

    for (let f = 0; f < currentLayer.length; f++) {
      const currentIdx = currentLayer[f];
      const currX = currentIdx % width;
      const currY = Math.floor(currentIdx / width);
      visitedCount++;
      if (recordVisits) steps.push({ type: 'visit', x: currX, y: currY });

      for (let i = 0; i < dx.length; i++) {
        const nextX = currX + dx[i];
        const nextY = currY + dy[i];
        if (nextX < 0 || nextX >= width || nextY < 0 || nextY >= height) continue;

        const nextIdx = nextY * width + nextX;
        if (cells[nextIdx] === 1) continue;

        if (
          dx[i] !== 0 &&
          dy[i] !== 0 &&
          isDiagonalBlocked(cells, width, currX, currY, nextX, nextY, diagonalPolicy)
        ) {
          continue;
        }

        if (weights && resolveCellWeight(weights, nextIdx) === null) continue;

        if (expandForward) {
          if (visitedF[nextIdx]) continue;
          visitedF[nextIdx] = 1;
          parentF[nextIdx] = currentIdx;
          nextLayer.push(nextIdx);
          if (recordFull) steps.push({ type: 'frontier', x: nextX, y: nextY });
          if (visitedB[nextIdx]) {
            meetNode = nextIdx;
            break;
          }
        } else {
          if (visitedB[nextIdx]) continue;
          visitedB[nextIdx] = 1;
          parentB[nextIdx] = currentIdx;
          nextLayer.push(nextIdx);
          if (recordFull) steps.push({ type: 'frontier', x: nextX, y: nextY });
          if (visitedF[nextIdx]) {
            meetNode = nextIdx;
            break;
          }
        }
      }
      if (meetNode !== -1) break;
    }

    if (expandForward) {
      frontierF = nextLayer;
    } else {
      frontierB = nextLayer;
    }
  }

  if (meetNode === -1) {
    return {
      steps,
      path: [],
      found: false,
      visitedCount,
      pathLength: 0,
      runtimeMs: nowMs() - startTime,
    };
  }

  // Reconstruct path: start -> meetNode -> end
  const forwardIndices: number[] = [];
  let curr = meetNode;
  while (curr !== -1) {
    forwardIndices.push(curr);
    curr = parentF[curr];
  }
  forwardIndices.reverse();

  const backwardIndices: number[] = [];
  curr = parentB[meetNode];
  while (curr !== -1) {
    backwardIndices.push(curr);
    curr = parentB[curr];
  }

  const allIndices = forwardIndices.concat(backwardIndices);
  const path: Point[] = [];
  let pathLength = 0;

  for (let i = 0; i < allIndices.length; i++) {
    const idx = allIndices[i];
    const pt = { x: idx % width, y: Math.floor(idx / width) };
    path.push(pt);
    if (recordVisits) steps.push({ type: 'path', x: pt.x, y: pt.y });

    if (i > 0) {
      const prev = path[i - 1];
      const stepDx = Math.abs(pt.x - prev.x);
      const stepDy = Math.abs(pt.y - prev.y);
      const isDiag = stepDx !== 0 && stepDy !== 0;
      const stepCost = isDiag ? moveCosts[4] ?? Math.SQRT2 : 1;
      const cellW = resolveCellWeight(weights, idx) ?? 1;
      pathLength += stepCost * cellW;
    }
  }

  return {
    steps,
    path,
    found: true,
    visitedCount,
    pathLength,
    runtimeMs: nowMs() - startTime,
  };
};
