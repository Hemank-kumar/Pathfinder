import { RecordingLevel } from '@/domain/types';

export type Point = { x: number; y: number };

// 0 = walkable, 1 = wall. Optional weights later (cost per cell).
export type Grid = Uint8Array; // flat array, index = y * width + x
export interface GridData {
  width: number;
  height: number;
  cells: Grid;
  weights?: Float32Array;
}

export type StepType = 'visit' | 'frontier' | 'path';
export interface Step {
  type: StepType;
  x: number;
  y: number;
}

export type DiagonalPolicy = 'allow_single_corner' | 'no_corner_cutting';

export interface AlgorithmOptions {
  allowDiagonal: boolean;
  heuristic?: 'manhattan' | 'euclidean' | 'octile';
  diagonalPolicy?: DiagonalPolicy;
  recordingLevel?: RecordingLevel;
  heuristicWeight?: number; // for Weighted A* (w >= 1.0)
}

export interface AlgorithmResult {
  steps: Step[]; // ordered log of events to replay
  path: Point[]; // final path, empty if none found
  found: boolean;
  visitedCount: number;
  pathLength: number; // in cells (or cost, if weighted)
  runtimeMs: number; // measured time of the pure computation
}

export type Algorithm = (
  grid: GridData,
  start: Point,
  end: Point,
  options: AlgorithmOptions
) => AlgorithmResult;

export type AlgorithmId =
  | 'dijkstra'
  | 'astar'
  | 'bfs'
  | 'dfs'
  | 'greedy'
  | 'bidirectional_astar'
  | 'bidirectional_bfs'
  | 'bidirectional_dijkstra'
  | 'weighted_astar'
  | 'jps';
