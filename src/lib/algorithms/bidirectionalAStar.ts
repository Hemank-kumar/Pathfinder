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
  emptyGridResult,
  getDiagonalPolicy,
  getGridMovement,
  isDiagonalBlocked,
  isValidGridInput,
  nowMs,
  resolveCellWeight,
  trivialGridResult,
} from './gridShared';

/**
 * Bidirectional A* Search on grids.
 * Expands alternating heuristic-guided waves from BOTH Start and End
 * simultaneously using admissible Pohl stopping criterion:
 * stops when min(topF, topB) >= bestMu.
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

  const heuristicFn = getHeuristic(options.heuristic, options.allowDiagonal);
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
  const heuristic = (ax: number, ay: number, bx: number, by: number) =>
    heuristicFn({ x: ax, y: ay }, { x: bx, y: by }) * heuristicScale;

  const steps: Step[] = [];
  const recordFull = (options.recordingLevel ?? 'full') === 'full';
  const recordVisits = (options.recordingLevel ?? 'full') !== 'none';

  const gF = new Float64Array(size).fill(Infinity);
  const gB = new Float64Array(size).fill(Infinity);
  const parentF = new Int32Array(size).fill(-1);
  const parentB = new Int32Array(size).fill(-1);
  const settledF = new Uint8Array(size);
  const settledB = new Uint8Array(size);

  const cmp = (
    a: { item: number; priority: number; tieBreak: number },
    b: { item: number; priority: number; tieBreak: number }
  ) => {
    if (a.priority !== b.priority) return a.priority - b.priority;
    if (a.tieBreak !== b.tieBreak) return a.tieBreak - b.tieBreak;
    return a.item - b.item;
  };

  const pqF = new PriorityQueue<number>(cmp);
  const pqB = new PriorityQueue<number>(cmp);

  const h0 = heuristic(start.x, start.y, end.x, end.y);
  gF[startIndex] = 0;
  gB[endIndex] = 0;
  pqF.push(startIndex, h0, h0);
  pqB.push(endIndex, h0, h0);

  if (recordFull) {
    steps.push({ type: 'frontier', x: start.x, y: start.y });
    steps.push({ type: 'frontier', x: end.x, y: end.y });
  }

  const { dx, dy, moveCosts } = getGridMovement(options.allowDiagonal);
  const diagonalPolicy = getDiagonalPolicy(options);

  let bestMu = Infinity;
  let meetNode = -1;
  let visitedCount = 0;
  let turn = 0;

  while (!pqF.isEmpty() && !pqB.isEmpty()) {
    const topF = pqF.peekPriority() ?? Infinity;
    const topB = pqB.peekPriority() ?? Infinity;
    if (Math.min(topF, topB) >= bestMu) {
      break;
    }

    // Alternate symmetrically so Start and End waves expand together visibly
    const expandForward =
      topF < bestMu && (turn % 2 === 0 || topB >= bestMu);
    turn++;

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
          gF[v] = candG;
          parentF[v] = u;
          const h = heuristic(nextX, nextY, end.x, end.y);
          pqF.push(v, candG + h, h);
          if (recordFull) steps.push({ type: 'frontier', x: nextX, y: nextY });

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
          gB[v] = candG;
          parentB[v] = u;
          const h = heuristic(nextX, nextY, start.x, start.y);
          pqB.push(v, candG + h, h);
          if (recordFull) steps.push({ type: 'frontier', x: nextX, y: nextY });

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
