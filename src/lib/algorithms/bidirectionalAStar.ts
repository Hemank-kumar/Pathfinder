import {
  Algorithm,
  AlgorithmOptions,
  AlgorithmResult,
  GridData,
  Point,
  Step,
} from './types';
import { getHeuristic } from '@/lib/utils/heuristics';
import { PriorityQueue } from '@/lib/utils/priorityQueue';
import {
  compareHeapPriority,
  emptyGridResult,
  getDiagonalPolicy,
  getGridMovement,
  getMinWalkableWeight,
  isDiagonalBlocked,
  isValidGridInput,
  nowMs,
  resolveAdmissibleGridHeuristic,
  resolveCellWeight,
  trivialGridResult,
} from './gridShared';

/**
 * Bidirectional A* Search on grids.
 * Uses consistent balanced potentials p(v) = (h(v, target) - h(start, v)) / 2
 * with keyF = gF + p(v) and keyB = gB - p(v), stopping when minKeyF + minKeyB >= bestMu.
 */
export const bidirectionalAStar: Algorithm = (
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

  const heuristicFn = getHeuristic(
    resolveAdmissibleGridHeuristic(options.heuristic, options.allowDiagonal),
    options.allowDiagonal
  );
  const heuristicScale = getMinWalkableWeight(cells, weights);
  const hToEnd = (ax: number, ay: number) =>
    heuristicFn({ x: ax, y: ay }, end) * heuristicScale;
  const hToStart = (ax: number, ay: number) =>
    heuristicFn(start, { x: ax, y: ay }) * heuristicScale;
  const potential = (ax: number, ay: number) =>
    (hToEnd(ax, ay) - hToStart(ax, ay)) * 0.5;

  const steps: Step[] = [];
  const recordFull = (options.recordingLevel ?? 'full') === 'full';
  const recordVisits = (options.recordingLevel ?? 'full') !== 'none';

  const gF = new Float64Array(size).fill(Infinity);
  const gB = new Float64Array(size).fill(Infinity);
  const parentF = new Int32Array(size).fill(-1);
  const parentB = new Int32Array(size).fill(-1);
  const settledF = new Uint8Array(size);
  const settledB = new Uint8Array(size);

  const pqF = new PriorityQueue<number>(compareHeapPriority);
  const pqB = new PriorityQueue<number>(compareHeapPriority);

  const h0 = hToEnd(start.x, start.y);
  const pStart = potential(start.x, start.y);
  const pEnd = potential(end.x, end.y);
  gF[startIndex] = 0;
  gB[endIndex] = 0;
  pqF.push(startIndex, pStart, h0);
  pqB.push(endIndex, -pEnd, h0);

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

      if (settledB[u] && gF[u] + gB[u] < bestMu) {
        bestMu = gF[u] + gB[u];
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
        const cellW = resolveCellWeight(weights, v);
        if (cellW === null) continue;

        const candG = gF[u] + moveCosts[i] * cellW;
        if (candG < gF[v]) {
          const isNew = gF[v] === Infinity;
          gF[v] = candG;
          parentF[v] = u;
          const h = hToEnd(nextX, nextY);
          const key = candG + potential(nextX, nextY);
          pqF.push(v, key, h);
          if (isNew && recordFull) steps.push({ type: 'frontier', x: nextX, y: nextY });

          if (gB[v] < Infinity && candG + gB[v] < bestMu) {
            bestMu = candG + gB[v];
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

      if (settledF[u] && gF[u] + gB[u] < bestMu) {
        bestMu = gF[u] + gB[u];
        meetNode = u;
      }

      const uWeight = resolveCellWeight(weights, u);
      if (uWeight === null) continue;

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
        if (resolveCellWeight(weights, v) === null) continue;

        const candG = gB[u] + moveCosts[i] * uWeight;
        if (candG < gB[v]) {
          const isNew = gB[v] === Infinity;
          gB[v] = candG;
          parentB[v] = u;
          const h = hToStart(nextX, nextY);
          const key = candG - potential(nextX, nextY);
          pqB.push(v, key, h);
          if (isNew && recordFull) steps.push({ type: 'frontier', x: nextX, y: nextY });

          if (gF[v] < Infinity && gF[v] + candG < bestMu) {
            bestMu = gF[v] + candG;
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

  const front: Point[] = [];
  let c = meetNode;
  while (c !== -1) {
    front.push({ x: c % width, y: Math.floor(c / width) });
    c = parentF[c];
  }
  front.reverse();

  const back: Point[] = [];
  c = parentB[meetNode];
  while (c !== -1) {
    back.push({ x: c % width, y: Math.floor(c / width) });
    c = parentB[c];
  }

  const path = [...front, ...back];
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
    pathLength: bestMu,
    runtimeMs: nowMs() - startTime,
  };
};
