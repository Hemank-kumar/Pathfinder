'use client';

import { useEffect, useRef } from 'react';
import { useSimStore } from '@/store/useSimStore';
import { advancePlaybackByElapsedTime } from './playbackTiming';

/**
 * Elapsed-time playback controller hook for Road Network simulation.
 * Advances Primary and Compare runs using active foreground wall-clock time:
 * - Immune to frame-rate fluctuations and slow foreground frames (no 100ms clamp loss).
 * - Pauses accumulation while the browser tab is hidden (`visibilitychange`).
 * - Supports duration presets (10s, 30s, 60s, 120s, custom, unrestricted),
 *   speed multipliers (0.25x..10x, Instant), and smooth mid-playback changes
 *   without resetting or restarting the animation.
 * - Measures live rendering FPS and publishes throttled updates (~3x/sec).
 */
export function useRoadPlayback() {
  const isPlaying = useSimStore((s) => s.isPlaying);
  const status = useSimStore((s) => s.status);
  const graphRun = useSimStore((s) => s.graphRun);
  const compareRun = useSimStore((s) => s.compareRun);
  const compareMode = useSimStore((s) => s.compareMode);

  const lastTimeRef = useRef<number>(0);
  const animRef = useRef<number | null>(null);
  const fpsFramesRef = useRef<number>(0);
  const fpsWindowStartRef = useRef<number>(0);
  const hiddenRef = useRef<boolean>(false);

  useEffect(() => {
    if (!isPlaying || status !== 'running' || !graphRun) {
      if (animRef.current) {
        cancelAnimationFrame(animRef.current);
        animRef.current = null;
      }
      return;
    }

    const nowInit = performance.now();
    lastTimeRef.current = nowInit;
    fpsWindowStartRef.current = nowInit;
    fpsFramesRef.current = 0;
    hiddenRef.current = typeof document !== 'undefined' ? document.hidden : false;

    const handleVisibility = () => {
      if (typeof document === 'undefined') return;
      if (document.hidden) {
        hiddenRef.current = true;
      } else {
        hiddenRef.current = false;
        // Re-anchor clock when tab becomes active again so hidden duration is excluded
        lastTimeRef.current = performance.now();
        fpsWindowStartRef.current = lastTimeRef.current;
        fpsFramesRef.current = 0;
      }
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibility);
    }

    const tick = () => {
      const state = useSimStore.getState();
      if (!state.isPlaying || state.status !== 'running') {
        animRef.current = null;
        return;
      }

      const now = performance.now();
      const rawDelta = Math.max(0, now - lastTimeRef.current);
      lastTimeRef.current = now;

      // Exclude backgrounded tab intervals cleanly while preserving true foreground frame deltas
      const deltaMs = hiddenRef.current ? 0 : rawDelta;

      // Throttled live FPS calculation (~every 350ms)
      fpsFramesRef.current += 1;
      const fpsElapsed = now - fpsWindowStartRef.current;
      let nextLiveFps: number | undefined;
      if (fpsElapsed >= 350) {
        nextLiveFps = Math.round((fpsFramesRef.current * 1000) / Math.max(1, fpsElapsed));
        fpsFramesRef.current = 0;
        fpsWindowStartRef.current = now;
      }

      const {
        playbackIndex,
        comparePlaybackIndex,
        primaryCompleted,
        compareCompleted,
        elapsedTimeMs,
        compareElapsedTimeMs,
        durationPreset,
        customDurationSec,
        speedMultiplier,
        isAutoSpeed,
        eventsPerFrame,
      } = state;

      const isInstant = speedMultiplier === 'instant';
      const numericSpeed = typeof speedMultiplier === 'number' ? speedMultiplier : 1;

      const primaryTotal = graphRun.edgeIds.length;
      const hasCompare = compareMode && compareRun !== null;
      const compareTotal = hasCompare && compareRun ? compareRun.edgeIds.length : 0;

      const hasPrimaryPath = graphRun.found && graphRun.pathEdges.length > 0;
      const hasComparePath = Boolean(compareRun && compareRun.found && compareRun.pathEdges.length > 0);

      let nextPrimaryIdx = playbackIndex;
      let nextPrimaryTime = elapsedTimeMs;
      let isPrimaryFinished = primaryCompleted || playbackIndex >= primaryTotal;

      if (!isPrimaryFinished && deltaMs > 0) {
        const step = advancePlaybackByElapsedTime({
          totalEvents: primaryTotal,
          currentIndex: playbackIndex,
          activeElapsedMs: elapsedTimeMs,
          deltaMs,
          preset: durationPreset,
          customDurationSec,
          speedMultiplier: numericSpeed,
          isInstant,
          isAutoSpeed,
          eventsPerFrame,
          hasFinalPath: hasPrimaryPath,
        });
        nextPrimaryIdx = step.nextIndex;
        nextPrimaryTime = step.nextActiveElapsedMs;
        isPrimaryFinished = step.finished;
      } else if (isPrimaryFinished && primaryTotal === 0) {
        isPrimaryFinished = true;
      }

      let nextCompareIdx = comparePlaybackIndex;
      let nextCompareTime = compareElapsedTimeMs;
      let isCompareFinished =
        !hasCompare || compareCompleted || comparePlaybackIndex >= compareTotal;

      if (hasCompare && !isCompareFinished && deltaMs > 0) {
        const compStep = advancePlaybackByElapsedTime({
          totalEvents: compareTotal,
          currentIndex: comparePlaybackIndex,
          activeElapsedMs: compareElapsedTimeMs,
          deltaMs,
          preset: durationPreset,
          customDurationSec,
          speedMultiplier: numericSpeed,
          isInstant,
          isAutoSpeed,
          eventsPerFrame,
          hasFinalPath: hasComparePath,
        });
        nextCompareIdx = compStep.nextIndex;
        nextCompareTime = compStep.nextActiveElapsedMs;
        isCompareFinished = compStep.finished;
      }

      const allFinished = isPrimaryFinished && isCompareFinished;

      useSimStore.setState({
        playbackIndex: nextPrimaryIdx,
        comparePlaybackIndex: nextCompareIdx,
        elapsedTimeMs: nextPrimaryTime,
        compareElapsedTimeMs: nextCompareTime,
        primaryCompleted: isPrimaryFinished,
        compareCompleted: isCompareFinished,
        ...(nextLiveFps !== undefined ? { liveFps: nextLiveFps } : {}),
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
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibility);
      }
      if (animRef.current) {
        cancelAnimationFrame(animRef.current);
        animRef.current = null;
      }
    };
  }, [isPlaying, status, graphRun, compareRun, compareMode]);
}
