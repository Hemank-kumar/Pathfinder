'use client';

import { useEffect, useRef } from 'react';
import { useSimStore } from '@/store/useSimStore';

/**
 * Playback controller hook for Road Network simulation.
 * Ensures both Primary and Compare algorithms run simultaneously and independently:
 * - Each algorithm advances at eventsPerFrame rate until its own run completes.
 * - If one algorithm finishes early or finds its path, it freezes its time/steps,
 *   while the other algorithm continues running until it also completes.
 * - Elapsed time and steps are counted independently for both algorithms.
 * - Status transitions to 'completed' only when BOTH algorithms are finished.
 */
export function useRoadPlayback() {
  const isPlaying = useSimStore((s) => s.isPlaying);
  const status = useSimStore((s) => s.status);
  const eventsPerFrame = useSimStore((s) => s.eventsPerFrame);
  const graphRun = useSimStore((s) => s.graphRun);
  const compareRun = useSimStore((s) => s.compareRun);
  const compareMode = useSimStore((s) => s.compareMode);

  const lastTimeRef = useRef<number>(0);
  const animRef = useRef<number | null>(null);

  useEffect(() => {
    if (!isPlaying || status !== 'running' || !graphRun) {
      if (animRef.current) {
        cancelAnimationFrame(animRef.current);
        animRef.current = null;
      }
      return;
    }

    lastTimeRef.current = performance.now();

    const tick = () => {
      const state = useSimStore.getState();
      if (!state.isPlaying || state.status !== 'running') {
        animRef.current = null;
        return;
      }

      const now = performance.now();
      // Clamp deltaMs to avoid huge jumps if tab was backgrounded
      const deltaMs = Math.min(100, Math.max(1, now - lastTimeRef.current));
      lastTimeRef.current = now;

      const {
        playbackIndex,
        comparePlaybackIndex,
        primaryCompleted,
        compareCompleted,
        elapsedTimeMs,
        compareElapsedTimeMs,
      } = state;

      const primaryTotal = graphRun.edgeIds.length;
      const hasCompare = compareMode && compareRun !== null;
      const compareTotal = hasCompare && compareRun ? compareRun.edgeIds.length : 0;

      // Primary algorithm progression
      let nextPrimaryIdx = playbackIndex;
      let nextPrimaryTime = elapsedTimeMs;
      let isPrimaryFinished = primaryCompleted || playbackIndex >= primaryTotal;

      if (!isPrimaryFinished) {
        nextPrimaryIdx = Math.min(primaryTotal, playbackIndex + eventsPerFrame);
        nextPrimaryTime += deltaMs;
        if (nextPrimaryIdx >= primaryTotal) {
          isPrimaryFinished = true;
        }
      }

      // Compare algorithm progression
      let nextCompareIdx = comparePlaybackIndex;
      let nextCompareTime = compareElapsedTimeMs;
      let isCompareFinished = !hasCompare || compareCompleted || comparePlaybackIndex >= compareTotal;

      if (hasCompare && !isCompareFinished) {
        nextCompareIdx = Math.min(compareTotal, comparePlaybackIndex + eventsPerFrame);
        nextCompareTime += deltaMs;
        if (nextCompareIdx >= compareTotal) {
          isCompareFinished = true;
        }
      }

      const allFinished = isPrimaryFinished && isCompareFinished;

      useSimStore.setState({
        playbackIndex: nextPrimaryIdx,
        comparePlaybackIndex: nextCompareIdx,
        elapsedTimeMs: nextPrimaryTime,
        compareElapsedTimeMs: nextCompareTime,
        primaryCompleted: isPrimaryFinished,
        compareCompleted: isCompareFinished,
        ...(allFinished ? { isPlaying: false, status: 'completed' } : {}),
      });

      if (!allFinished) {
        animRef.current = requestAnimationFrame(tick);
      } else {
        animRef.current = null;
      }
    };

    animRef.current = requestAnimationFrame(tick);

    return () => {
      if (animRef.current) {
        cancelAnimationFrame(animRef.current);
        animRef.current = null;
      }
    };
  }, [isPlaying, status, graphRun, compareRun, compareMode, eventsPerFrame]);
}
