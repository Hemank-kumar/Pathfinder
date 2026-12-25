import { GraphRun } from '@/lib/algorithms/graphVersions/types';

export type EdgePhase = 'unexplored' | 'frontier' | 'explored' | 'path';

export interface EdgeExplorationState {
  forward?: EdgePhase;
  reverse?: EdgePhase;
}

export type ResolvedEdgeCategory =
  | 'unexplored'
  | 'path'
  | 'meeting'
  | 'blended'
  | 'forward_frontier'
  | 'forward_explored'
  | 'reverse_frontier'
  | 'reverse_explored';

/**
 * Pure reducer building per-edge, per-direction exploration state up to `playbackIndex`.
 * Final-path edges always promote to 'path' once `revealPath` is true.
 */
export function computeEdgeExplorationStates(
  run: GraphRun,
  playbackIndex: number,
  frontierWindow: number = 50,
  revealPath: boolean = false
): Map<number, EdgeExplorationState> {
  const states = new Map<number, EdgeExplorationState>();
  const count = Math.min(Math.max(0, playbackIndex), run.edgeIds.length);
  const isAtEnd = count >= run.edgeIds.length;
  const frontierStart = isAtEnd ? count : Math.max(0, count - frontierWindow);
  const dirs = run.directions;

  for (let i = 0; i < count; i++) {
    const eid = run.edgeIds[i];
    if (eid < 0) continue;
    const isReverse = dirs ? dirs[i] === 1 : run.explorationDirection === 'reverse';
    const phase: EdgePhase = !isAtEnd && i >= frontierStart ? 'frontier' : 'explored';

    let entry = states.get(eid);
    if (!entry) {
      entry = {};
      states.set(eid, entry);
    }

    if (isReverse) {
      // Frontier takes precedence if still inside active frontier window; else mark explored
      if (phase === 'frontier' || !entry.reverse) {
        entry.reverse = phase;
      } else if (entry.reverse === 'frontier' && phase === 'explored') {
        entry.reverse = 'explored';
      }
    } else {
      if (phase === 'frontier' || !entry.forward) {
        entry.forward = phase;
      } else if (entry.forward === 'frontier' && phase === 'explored') {
        entry.forward = 'explored';
      }
    }
  }

  if (revealPath && run.found && run.pathEdges.length > 0) {
    for (let i = 0; i < run.pathEdges.length; i++) {
      const eid = run.pathEdges[i];
      let entry = states.get(eid);
      if (!entry) {
        entry = {};
        states.set(eid, entry);
      }
      if (entry.forward || !entry.reverse) entry.forward = 'path';
      if (entry.reverse) entry.reverse = 'path';
    }
  }

  return states;
}

/**
 * Classifies rendered edge category from an EdgeExplorationState.
 * Priority: final path > meeting edge > dual-side blended > active frontier > explored.
 */
export function resolveEdgeRenderCategory(
  edgeId: number,
  state: EdgeExplorationState | undefined,
  meetingEdgeId: number = -1
): ResolvedEdgeCategory {
  if (!state) return 'unexplored';
  if (state.forward === 'path' || state.reverse === 'path') return 'path';

  const hasFwd = state.forward !== undefined && state.forward !== 'unexplored';
  const hasRev = state.reverse !== undefined && state.reverse !== 'unexplored';

  if (edgeId === meetingEdgeId && (hasFwd || hasRev)) return 'meeting';
  if (hasFwd && hasRev) return 'blended';
  if (state.forward === 'frontier') return 'forward_frontier';
  if (state.reverse === 'frontier') return 'reverse_frontier';
  if (state.forward === 'explored') return 'forward_explored';
  if (state.reverse === 'explored') return 'reverse_explored';
  return 'unexplored';
}

/**
 * Computes normalized [0..1] progress per direction and total forward/reverse event counts.
 */
export function computeDirectionalProgress(
  run: GraphRun,
  playbackIndex: number
): {
  forwardExplored: number;
  forwardTotal: number;
  reverseExplored: number;
  reverseTotal: number;
  forwardPct: number;
  reversePct: number;
} {
  const total = run.edgeIds.length;
  const active = Math.min(Math.max(0, playbackIndex), total);
  const dirs = run.directions;

  let forwardTotal = 0;
  let reverseTotal = 0;
  let forwardExplored = 0;
  let reverseExplored = 0;

  for (let i = 0; i < total; i++) {
    const isRev = dirs ? dirs[i] === 1 : run.explorationDirection === 'reverse';
    if (isRev) {
      reverseTotal++;
      if (i < active) reverseExplored++;
    } else {
      forwardTotal++;
      if (i < active) forwardExplored++;
    }
  }

  return {
    forwardExplored,
    forwardTotal,
    reverseExplored,
    reverseTotal,
    forwardPct: forwardTotal > 0 ? Math.round((forwardExplored / forwardTotal) * 100) : 0,
    reversePct: reverseTotal > 0 ? Math.round((reverseExplored / reverseTotal) * 100) : 0,
  };
}
