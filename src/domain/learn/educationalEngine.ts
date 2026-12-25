import { ALGORITHM_REGISTRY } from '@/domain/routing/registry';
import {
  getGridMovement,
  isDiagonalBlocked,
  resolveCellWeight,
} from '@/lib/algorithms/gridShared';
import { GridData, Point } from '@/lib/algorithms/types';
import { PriorityQueue } from '@/lib/utils/priorityQueue';

export type LearnAlgorithmId = 'astar' | 'dijkstra' | 'bfs' | 'dfs' | 'greedy';

export interface FrontierEntrySnapshot {
  x: number;
  y: number;
  g: number;
  h: number;
  f: number;
}

export interface EducationalFrame {
  stepIndex: number;
  action: 'init' | 'pop' | 'relax' | 'skip' | 'found' | 'unreachable';
  highlightedLine: number; // 1-based index into pseudocode
  explanation: string;
  currentNode: Point | null;
  targetNeighbor: Point | null;
  frontier: FrontierEntrySnapshot[];
  visitedKeys: string[];
  parents: Record<string, { px: number; py: number }>;
  scores: Record<string, { g: number; h: number; f: number }>;
  path: Point[];
}

export interface EducationalTrace {
  algorithm: LearnAlgorithmId;
  name: string;
  pseudocode: string[];
  frames: EducationalFrame[];
  found: boolean;
  complexity: { time: string; space: string };
  limitations: string;
  recommendedUseCases: string;
  optimalitySummary: string;
}

export const EDUCATIONAL_PSEUDOCODE: Record<LearnAlgorithmId, string[]> = {
  astar: [
    '1. g[start] = 0; f[start] = h(start, goal); open.push(start, f[start])',
    '2. while open is not empty:',
    '3.   u = open.popMinBy(f, h, id)',
    '4.   if u == goal: return reconstructPath(u)',
    '5.   if visited[u]: continue; mark visited[u] = true',
    '6.   for each neighbor v of u:',
    '7.     tentativeG = g[u] + cost(u, v)',
    '8.     if tentativeG < g[v]: parent[v] = u; g[v] = tentativeG; open.push(v)',
  ],
  dijkstra: [
    '1. dist[start] = 0; pq.push(start, 0)',
    '2. while pq is not empty:',
    '3.   u = pq.popMinBy(dist, id)',
    '4.   if u == goal: return reconstructPath(u)',
    '5.   if visited[u]: continue; mark visited[u] = true',
    '6.   for each neighbor v of u:',
    '7.     alt = dist[u] + cost(u, v)',
    '8.     if alt < dist[v]: parent[v] = u; dist[v] = alt; pq.push(v)',
  ],
  bfs: [
    '1. queue.enqueue(start); visited[start] = true',
    '2. while queue is not empty:',
    '3.   u = queue.dequeue()',
    '4.   if u == goal: return reconstructPath(u)',
    '5.   for each neighbor v of u:',
    '6.     if not visited[v]:',
    '7.       visited[v] = true; parent[v] = u; dist[v] = dist[u] + 1',
    '8.       queue.enqueue(v)',
  ],
  dfs: [
    '1. stack.push(start); discovered[start] = true',
    '2. while stack is not empty:',
    '3.   u = stack.pop()',
    '4.   if u == goal: return reconstructPath(u)',
    '5.   mark visited[u] = true',
    '6.   for each neighbor v of u:',
    '7.     if not discovered[v]:',
    '8.       discovered[v] = true; parent[v] = u; stack.push(v)',
  ],
  greedy: [
    '1. pq.push(start, h(start, goal))',
    '2. while pq is not empty:',
    '3.   u = pq.popMinBy(h, id)',
    '4.   if u == goal: return reconstructPath(u)',
    '5.   if visited[u]: continue; mark visited[u] = true',
    '6.   for each neighbor v of u:',
    '7.     if not visited[v] and not seen[v]:',
    '8.       seen[v] = true; parent[v] = u; pq.push(v, h(v, goal))',
  ],
};

function keyOf(x: number, y: number): string {
  return `${x},${y}`;
}

function calcH(
  x: number,
  y: number,
  ex: number,
  ey: number,
  heuristic: 'manhattan' | 'euclidean' | 'octile'
): number {
  const dx = Math.abs(x - ex);
  const dy = Math.abs(y - ey);
  if (heuristic === 'manhattan') return dx + dy;
  if (heuristic === 'euclidean') return Math.hypot(dx, dy);
  return Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy);
}

/**
 * Generates an instrumented frame-by-frame educational trace for small inspection grids
 * (capped to prevent high-memory React state bloat during normal simulation).
 */
export function buildEducationalTrace(
  algorithm: LearnAlgorithmId,
  grid: GridData,
  start: Point,
  end: Point,
  allowDiagonal: boolean = false,
  heuristic: 'manhattan' | 'euclidean' | 'octile' = 'manhattan',
  maxFrames: number = 600
): EducationalTrace {
  const cap = ALGORITHM_REGISTRY[algorithm];
  const pseudocode = EDUCATIONAL_PSEUDOCODE[algorithm];
  const n = grid.width * grid.height;

  const gScore = new Float64Array(n).fill(Infinity);
  const visited = new Uint8Array(n);
  const seen = new Uint8Array(n);
  const parentIdx = new Int32Array(n).fill(-1);
  const parentRecord: Record<string, { px: number; py: number }> = {};
  const scoreRecord: Record<string, { g: number; h: number; f: number }> = {};
  const visitedKeys: string[] = [];

  const idxOf = (x: number, y: number) => y * grid.width + x;
  const ptOf = (idx: number): Point => ({
    x: idx % grid.width,
    y: Math.floor(idx / grid.width),
  });

  const frames: EducationalFrame[] = [];
  const activeFrontier = new Map<number, FrontierEntrySnapshot>();

  const snapshotFrontier = (): FrontierEntrySnapshot[] =>
    Array.from(activeFrontier.values())
      .sort((a, b) => a.f - b.f || a.h - b.h || a.y - b.y || a.x - b.x)
      .slice(0, 14);

  const pushFrame = (
    action: EducationalFrame['action'],
    highlightedLine: number,
    explanation: string,
    currentNode: Point | null,
    targetNeighbor: Point | null = null,
    path: Point[] = []
  ) => {
    if (frames.length >= maxFrames) return;
    frames.push({
      stepIndex: frames.length,
      action,
      highlightedLine,
      explanation,
      currentNode,
      targetNeighbor,
      frontier: snapshotFrontier(),
      visitedKeys: [...visitedKeys],
      parents: { ...parentRecord },
      scores: { ...scoreRecord },
      path: [...path],
    });
  };

  const reconstruct = (endI: number): Point[] => {
    const out: Point[] = [];
    let c = endI;
    while (c !== -1) {
      out.push(ptOf(c));
      c = parentIdx[c];
    }
    out.reverse();
    return out;
  };

  const startIdx = idxOf(start.x, start.y);
  const endIdx = idxOf(end.x, end.y);
  const h0 =
    algorithm === 'astar' || algorithm === 'greedy'
      ? calcH(start.x, start.y, end.x, end.y, heuristic)
      : 0;
  const f0 = algorithm === 'greedy' ? h0 : h0;

  gScore[startIdx] = 0;
  seen[startIdx] = 1;
  scoreRecord[keyOf(start.x, start.y)] = { g: 0, h: h0, f: f0 };
  activeFrontier.set(startIdx, { x: start.x, y: start.y, g: 0, h: h0, f: f0 });

  pushFrame(
    'init',
    1,
    `Initialized start (${start.x}, ${start.y}) with g=0${
      algorithm === 'astar' || algorithm === 'greedy' ? `, h=${h0.toFixed(2)}, f=${f0.toFixed(2)}` : ''
    }.`,
    start
  );

  const pq = new PriorityQueue<number>(
    (a, b) => a.priority - b.priority || a.tieBreak - b.tieBreak || a.item - b.item
  );
  const fifo: number[] = [];
  const lifo: number[] = [];

  if (algorithm === 'bfs') {
    visited[startIdx] = 1;
    visitedKeys.push(keyOf(start.x, start.y));
    fifo.push(startIdx);
  } else if (algorithm === 'dfs') {
    lifo.push(startIdx);
  } else {
    pq.push(startIdx, f0, h0);
  }

  let found = false;
  let finalPath: Point[] = [];

  const popNext = (): number | undefined => {
    if (algorithm === 'bfs') return fifo.shift();
    if (algorithm === 'dfs') return lifo.pop();
    return pq.pop();
  };

  while (frames.length < maxFrames) {
    const uIdx = popNext();
    if (uIdx === undefined) break;

    const u = ptOf(uIdx);
    activeFrontier.delete(uIdx);

    if (algorithm !== 'bfs' && algorithm !== 'dfs' && visited[uIdx]) {
      pushFrame(
        'skip',
        5,
        `Skipped stale frontier entry (${u.x}, ${u.y}) — already visited.`,
        u
      );
      continue;
    }

    pushFrame(
      'pop',
      3,
      `Popped (${u.x}, ${u.y}) from frontier (g=${
        Number.isFinite(gScore[uIdx]) ? gScore[uIdx].toFixed(2) : '∞'
      }).`,
      u
    );

    if (uIdx === endIdx) {
      found = true;
      finalPath = reconstruct(endIdx);
      pushFrame(
        'found',
        4,
        `Reached target (${end.x}, ${end.y})! Path has ${finalPath.length} cells.`,
        u,
        null,
        finalPath
      );
      break;
    }

    if (algorithm !== 'bfs') {
      visited[uIdx] = 1;
      visitedKeys.push(keyOf(u.x, u.y));
    }

    const { dx, dy, moveCosts } = getGridMovement(allowDiagonal);
    const neighbors: Array<{ x: number; y: number; stepCost: number }> = [];
    for (let d = 0; d < dx.length; d++) {
      const nx = u.x + dx[d];
      const ny = u.y + dy[d];
      if (nx < 0 || nx >= grid.width || ny < 0 || ny >= grid.height) continue;
      const nIdx = idxOf(nx, ny);
      if (grid.cells[nIdx] === 1) continue;
      if (
        dx[d] !== 0 &&
        dy[d] !== 0 &&
        isDiagonalBlocked(grid.cells, grid.width, u.x, u.y, nx, ny, 'allow_single_corner')
      ) {
        continue;
      }
      const w = resolveCellWeight(grid.weights, nIdx);
      if (w === null) continue;
      neighbors.push({ x: nx, y: ny, stepCost: moveCosts[d] * w });
    }
    for (let i = 0; i < neighbors.length; i++) {
      const nb = neighbors[i];
      const vIdx = idxOf(nb.x, nb.y);

      if (algorithm === 'bfs') {
        if (visited[vIdx]) continue;
        visited[vIdx] = 1;
        visitedKeys.push(keyOf(nb.x, nb.y));
        gScore[vIdx] = gScore[uIdx] + 1;
        parentIdx[vIdx] = uIdx;
        parentRecord[keyOf(nb.x, nb.y)] = { px: u.x, py: u.y };
        scoreRecord[keyOf(nb.x, nb.y)] = { g: gScore[vIdx], h: 0, f: gScore[vIdx] };
        const snap = { x: nb.x, y: nb.y, g: gScore[vIdx], h: 0, f: gScore[vIdx] };
        activeFrontier.set(vIdx, snap);
        fifo.push(vIdx);
        pushFrame(
          'relax',
          8,
          `Discovered (${nb.x}, ${nb.y}) at hop depth ${gScore[vIdx]}; parent = (${u.x}, ${u.y}).`,
          u,
          { x: nb.x, y: nb.y }
        );
      } else if (algorithm === 'dfs') {
        if (seen[vIdx]) continue;
        seen[vIdx] = 1;
        gScore[vIdx] = gScore[uIdx] + 1;
        parentIdx[vIdx] = uIdx;
        parentRecord[keyOf(nb.x, nb.y)] = { px: u.x, py: u.y };
        scoreRecord[keyOf(nb.x, nb.y)] = { g: gScore[vIdx], h: 0, f: gScore[vIdx] };
        activeFrontier.set(vIdx, { x: nb.x, y: nb.y, g: gScore[vIdx], h: 0, f: gScore[vIdx] });
        lifo.push(vIdx);
        pushFrame(
          'relax',
          8,
          `Pushed undiscovered neighbor (${nb.x}, ${nb.y}) onto DFS stack; parent = (${u.x}, ${u.y}).`,
          u,
          { x: nb.x, y: nb.y }
        );
      } else if (algorithm === 'greedy') {
        if (visited[vIdx] || seen[vIdx]) continue;
        seen[vIdx] = 1;
        const stepH = calcH(nb.x, nb.y, end.x, end.y, heuristic);
        gScore[vIdx] = gScore[uIdx] + nb.stepCost;
        parentIdx[vIdx] = uIdx;
        parentRecord[keyOf(nb.x, nb.y)] = { px: u.x, py: u.y };
        scoreRecord[keyOf(nb.x, nb.y)] = { g: gScore[vIdx], h: stepH, f: stepH };
        activeFrontier.set(vIdx, { x: nb.x, y: nb.y, g: gScore[vIdx], h: stepH, f: stepH });
        pq.push(vIdx, stepH, stepH);
        pushFrame(
          'relax',
          8,
          `Queued (${nb.x}, ${nb.y}) with heuristic h=${stepH.toFixed(2)} (ignores path cost g=${gScore[vIdx].toFixed(2)}).`,
          u,
          { x: nb.x, y: nb.y }
        );
      } else {
        // A* and Dijkstra
        if (visited[vIdx]) continue;
        const prevG = gScore[vIdx];
        const tentativeG = gScore[uIdx] + nb.stepCost;
        if (tentativeG < prevG) {
          const hVal =
            algorithm === 'astar' ? calcH(nb.x, nb.y, end.x, end.y, heuristic) : 0;
          const fVal = tentativeG + hVal;
          gScore[vIdx] = tentativeG;
          parentIdx[vIdx] = uIdx;
          parentRecord[keyOf(nb.x, nb.y)] = { px: u.x, py: u.y };
          scoreRecord[keyOf(nb.x, nb.y)] = { g: tentativeG, h: hVal, f: fVal };
          activeFrontier.set(vIdx, { x: nb.x, y: nb.y, g: tentativeG, h: hVal, f: fVal });
          pq.push(vIdx, fVal, hVal);
          pushFrame(
            'relax',
            8,
            `Relaxed (${nb.x}, ${nb.y}): g ${
              Number.isFinite(prevG) ? prevG.toFixed(2) : '∞'
            } -> ${tentativeG.toFixed(2)}${
              algorithm === 'astar' ? `, h=${hVal.toFixed(2)}, f=${fVal.toFixed(2)}` : ''
            }.`,
            u,
            { x: nb.x, y: nb.y }
          );
        }
      }
    }
  }

  if (!found) {
    pushFrame(
      'unreachable',
      2,
      `Frontier exhausted without reaching target (${end.x}, ${end.y}).`,
      null
    );
  }

  const optimalitySummary =
    cap.optimalityGuarantee === 'optimal'
      ? 'Guaranteed optimal shortest path for non-negative weights.'
      : cap.optimalityGuarantee === 'optimal_unweighted_4dir'
      ? 'Optimal only on uniform-cost / unweighted hop-count graphs.'
      : 'Heuristic/traversal search without global optimality guarantee.';

  return {
    algorithm,
    name: cap.name,
    pseudocode,
    frames,
    found,
    complexity: cap.complexity,
    limitations: cap.limitations,
    recommendedUseCases: cap.recommendedUseCases,
    optimalitySummary,
  };
}
