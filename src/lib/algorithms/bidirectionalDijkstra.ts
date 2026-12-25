import {
  Algorithm,
  AlgorithmOptions,
  AlgorithmResult,
  GridData,
  Point,
  Step,
} from './types';
import { PriorityQueue } from '@/lib/utils/priorityQueue';
import {
  compareHeapPriority,
  emptyGridResult,
  getDiagonalPolicy,
  getGridMovement,
  isDiagonalBlocked,
  isValidGridInput,
  nowMs,
  resolveCellWeight,
  trivialGridResult,
} from './gridShared';

export const bidirectionalDijkstra: Algorithm = (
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

  const distF = new Float64Array(size).fill(Infinity);
  const distB = new Float64Array(size).fill(Infinity);
  const parentF = new Int32Array(size).fill(-1);
  const parentB = new Int32Array(size).fill(-1);
  const settledF = new Uint8Array(size);
  const settledB = new Uint8Array(size);

  const pqF = new PriorityQueue<number>(compareHeapPriority);
  const pqB = new PriorityQueue<number>(compareHeapPriority);

  distF[startIndex] = 0;
  distB[endIndex] = 0;
  pqF.push(startIndex, 0);
  pqB.push(endIndex, 0);

  if (recordFull) {
    steps.push({ type: 'frontier', x: start.x, y: start.y });
    steps.push({ type: 'frontier', x: end.x, y: end.y });
  }

  const { dx, dy, moveCosts } = getGridMovement(options.allowDiagonal);
  const diagonalPolicy = getDiagonalPolicy(options);

  let bestMu = Infinity;
  let meetNode = -1;
  let visitedCount = 0;

  while (!pqF.isEmpty() && !pqB.isEmpty()) {
    while (!pqF.isEmpty()) {
      const peek = pqF.peek();
      if (peek !== undefined && settledF[peek]) {
        pqF.pop();
      } else {
        break;
      }
    }
    while (!pqB.isEmpty()) {
      const peek = pqB.peek();
      if (peek !== undefined && settledB[peek]) {
        pqB.pop();
      } else {
        break;
      }
    }
    if (pqF.isEmpty() || pqB.isEmpty()) break;

    const topF = pqF.peekPriority() ?? Infinity;
    const topB = pqB.peekPriority() ?? Infinity;
    if (topF + topB >= bestMu) {
      break;
    }

    const expandForward = topF <= topB;
    if (expandForward) {
      const u = pqF.pop()!;
      if (settledF[u]) continue;
      settledF[u] = 1;
      visitedCount++;

      const currX = u % width;
      const currY = Math.floor(u / width);
      if (recordVisits) steps.push({ type: 'visit', x: currX, y: currY });

      if (settledB[u] && distF[u] + distB[u] < bestMu) {
        bestMu = distF[u] + distB[u];
        meetNode = u;
      }

      for (let i = 0; i < dx.length; i++) {
        const nextX = currX + dx[i];
        const nextY = currY + dy[i];
        if (nextX < 0 || nextX >= width || nextY < 0 || nextY >= height) continue;
        const v = nextY * width + nextX;
        if (cells[v] === 1 || settledF[v]) continue;

        if (
          dx[i] !== 0 &&
          dy[i] !== 0 &&
          isDiagonalBlocked(cells, width, currX, currY, nextX, nextY, diagonalPolicy)
        ) {
          continue;
        }

        const w = resolveCellWeight(weights, v);
        if (w === null) continue;

        const cand = distF[u] + moveCosts[i] * w;
        if (cand < distF[v]) {
          const isNew = distF[v] === Infinity;
          distF[v] = cand;
          parentF[v] = u;
          pqF.push(v, cand);
          if (isNew && recordFull) steps.push({ type: 'frontier', x: nextX, y: nextY });

          if (distB[v] < Infinity && cand + distB[v] < bestMu) {
            bestMu = cand + distB[v];
            meetNode = v;
          }
        }
      }
    } else {
      const u = pqB.pop()!;
      if (settledB[u]) continue;
      settledB[u] = 1;
      visitedCount++;

      const currX = u % width;
      const currY = Math.floor(u / width);
      if (recordVisits) steps.push({ type: 'visit', x: currX, y: currY });

      if (settledF[u] && distF[u] + distB[u] < bestMu) {
        bestMu = distF[u] + distB[u];
        meetNode = u;
      }

      // Cost of entering cell u from neighbor v in reverse direction uses weight of u
      const wU = resolveCellWeight(weights, u);
      if (wU === null) continue;

      for (let i = 0; i < dx.length; i++) {
        const nextX = currX + dx[i];
        const nextY = currY + dy[i];
        if (nextX < 0 || nextX >= width || nextY < 0 || nextY >= height) continue;
        const v = nextY * width + nextX;
        if (cells[v] === 1 || settledB[v]) continue;

        if (
          dx[i] !== 0 &&
          dy[i] !== 0 &&
          isDiagonalBlocked(cells, width, currX, currY, nextX, nextY, diagonalPolicy)
        ) {
          continue;
        }

        if (weights && resolveCellWeight(weights, v) === null) continue;

        const cand = distB[u] + moveCosts[i] * wU;
        if (cand < distB[v]) {
          const isNew = distB[v] === Infinity;
          distB[v] = cand;
          parentB[v] = u;
          pqB.push(v, cand);
          if (isNew && recordFull) steps.push({ type: 'frontier', x: nextX, y: nextY });

          if (distF[v] < Infinity && distF[v] + cand < bestMu) {
            bestMu = distF[v] + cand;
            meetNode = v;
          }
        }
      }
    }
  }

  if (meetNode === -1 || !Number.isFinite(bestMu)) {
    return {
      steps,
      path: [],
      found: false,
      visitedCount,
      pathLength: 0,
      runtimeMs: nowMs() - startTime,
    };
  }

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

  const path: Point[] = [];
  for (const idx of forwardIndices.concat(backwardIndices)) {
    const pt = { x: idx % width, y: Math.floor(idx / width) };
    path.push(pt);
    if (recordVisits) steps.push({ type: 'path', x: pt.x, y: pt.y });
  }

  return {
    steps,
    path,
    found: true,
    visitedCount,
    pathLength: bestMu,
    runtimeMs: nowMs() - startTime,
  };
};
