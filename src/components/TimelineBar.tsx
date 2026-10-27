'use client';

import React from 'react';
import { useSimStore } from '@/store/useSimStore';
import { IconButton } from '@/components/ui';
import { Play, Pause, SkipBack, SkipForward, RotateCcw } from 'lucide-react';

export function TimelineBar() {
  const viewMode = useSimStore((s) => s.viewMode);
  const status = useSimStore((s) => s.status);
  const setStatus = useSimStore((s) => s.setStatus);

  // Grid mode state
  const currentStep = useSimStore((s) => s.currentStep);
  const totalSteps = useSimStore((s) => s.totalSteps);
  const setCurrentStep = useSimStore((s) => s.setCurrentStep);

  // Road network mode state
  const graphRun = useSimStore((s) => s.graphRun);
  const compareRun = useSimStore((s) => s.compareRun);
  const compareMode = useSimStore((s) => s.compareMode);
  const playbackIndex = useSimStore((s) => s.playbackIndex);
  const setPlaybackIndex = useSimStore((s) => s.setPlaybackIndex);
  const comparePlaybackIndex = useSimStore((s) => s.comparePlaybackIndex);
  const setComparePlaybackIndex = useSimStore((s) => s.setComparePlaybackIndex);
  const elapsedTimeMs = useSimStore((s) => s.elapsedTimeMs);
  const compareElapsedTimeMs = useSimStore((s) => s.compareElapsedTimeMs);
  const isPlaying = useSimStore((s) => s.isPlaying);
  const setIsPlaying = useSimStore((s) => s.setIsPlaying);
  const skipToResult = useSimStore((s) => s.skipToResult);
  const stepPlayback = useSimStore((s) => s.stepPlayback);

  const resetSimulation = useSimStore((s) => s.resetSimulation);

  const isRoadMode = viewMode === 'road_network';
  const isRunning = isRoadMode ? isPlaying : status === 'running';

  const primaryTotal = graphRun ? graphRun.edgeIds.length : 0;
  const compareTotal = compareMode && compareRun ? compareRun.edgeIds.length : 0;
  const maxRoadTotal = Math.max(primaryTotal, compareTotal);

  const currentCount = isRoadMode
    ? compareMode && compareRun
      ? Math.max(playbackIndex, comparePlaybackIndex)
      : playbackIndex
    : currentStep;
  const totalCount = isRoadMode ? maxRoadTotal : totalSteps;

  const hasEvents = totalCount > 0;

  const handleTogglePlay = () => {
    if (isRoadMode) {
      if (!graphRun) return;
      const isAllDone =
        playbackIndex >= primaryTotal &&
        (!compareMode || !compareRun || comparePlaybackIndex >= compareTotal);

      if (isAllDone) {
        setPlaybackIndex(0);
        if (compareMode && compareRun) {
          setComparePlaybackIndex(0);
        }
        useSimStore.setState({
          elapsedTimeMs: 0,
          compareElapsedTimeMs: 0,
          primaryCompleted: false,
          compareCompleted: false,
          pathRevealProgress: 0,
          comparePathRevealProgress: 0,
        });
        setIsPlaying(true);
        setStatus('running');
      } else {
        const next = !isPlaying;
        setIsPlaying(next);
        setStatus(next ? 'running' : 'paused');
      }
    } else {
      if (isRunning) {
        setStatus('paused');
      } else {
        if (currentStep >= totalSteps && totalSteps > 0) {
          setCurrentStep(0);
          useSimStore.setState({ elapsedTimeMs: 0 });
        }
        setStatus('running');
      }
    }
  };

  const handleStepBack = () => {
    if (isRoadMode) {
      stepPlayback(-1);
    } else {
      if (currentStep > 0) {
        setCurrentStep(currentStep - 1);
      }
    }
  };

  const handleStepForward = () => {
    if (isRoadMode) {
      stepPlayback(1);
    } else {
      if (currentStep < totalSteps) {
        setCurrentStep(currentStep + 1);
      }
    }
  };

  const handleScrub = (newVal: number) => {
    if (isRoadMode) {
      const nextPrimary = Math.min(primaryTotal, newVal);
      setPlaybackIndex(nextPrimary);

      let nextCompare = 0;
      if (compareMode && compareRun) {
        nextCompare = Math.min(compareTotal, newVal);
        setComparePlaybackIndex(nextCompare);
      }

      const primaryDone = nextPrimary >= primaryTotal;
      const compareDone = !compareMode || !compareRun || nextCompare >= compareTotal;
      const allDone = primaryDone && compareDone;

      useSimStore.setState({
        primaryCompleted: primaryDone,
        compareCompleted: compareDone,
        pathRevealProgress: primaryDone ? 1.0 : 0.0,
        comparePathRevealProgress: compareDone ? 1.0 : 0.0,
      });

      if (allDone) {
        setIsPlaying(false);
        setStatus('completed');
      }
    } else {
      setCurrentStep(newVal);
    }
  };

  const percentage = hasEvents ? (currentCount / totalCount) * 100 : 0;

  return (
    <div
      role="region"
      aria-label="Simulation timeline and playback"
      className="h-12 w-full bg-surface border-t border-line px-4 flex items-center gap-3 shrink-0 select-none z-30"
    >
      {/* Playback Controls */}
      <div className="flex items-center gap-1 shrink-0">
        <IconButton
          aria-label={isRunning ? 'Pause playback' : 'Play animation'}
          tooltip={isRunning ? 'Pause (Space)' : 'Play (Space)'}
          icon={isRunning ? <Pause size={18} /> : <Play size={18} />}
          onClick={handleTogglePlay}
          variant="secondary"
          disabled={!hasEvents}
        />

        <IconButton
          aria-label="Step backward"
          tooltip="Step backward (Left arrow)"
          icon={<SkipBack size={18} />}
          disabled={!hasEvents || currentCount <= 0}
          onClick={handleStepBack}
        />

        <IconButton
          aria-label="Step forward"
          tooltip="Step forward (Right arrow)"
          icon={<SkipForward size={18} />}
          disabled={!hasEvents || currentCount >= totalCount}
          onClick={handleStepForward}
        />

        <IconButton
          aria-label="Reset simulation"
          tooltip="Reset (R)"
          icon={<RotateCcw size={18} />}
          onClick={resetSimulation}
        />

        {isRoadMode && (
          <button
            type="button"
            onClick={skipToResult}
            disabled={!hasEvents || currentCount >= totalCount}
            className="ml-1 px-2.5 py-1 text-xs font-medium rounded border border-line bg-surface-2 hover:bg-surface-3 text-fg-muted hover:text-fg disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          >
            Skip to result
          </button>
        )}
      </div>

      {/* Scrubber slider */}
      <div className="flex-1 flex items-center gap-3 min-w-0">
        <div className="relative flex-1 flex items-center h-4">
          {/* Track background */}
          <div className="absolute w-full h-1 bg-surface-3 rounded-full overflow-hidden">
            <div
              className="h-full bg-primary"
              style={{ width: `${percentage}%` }}
            />
          </div>

          <input
            type="range"
            min={0}
            max={Math.max(1, totalCount)}
            value={currentCount}
            disabled={!hasEvents}
            onChange={(e) => handleScrub(Number(e.target.value))}
            aria-label="Timeline scrub position"
            className="absolute w-full h-4 opacity-0 cursor-pointer disabled:cursor-not-allowed z-10"
          />

          <div
            className="absolute w-3.5 h-3.5 bg-surface border border-line-strong rounded-full shadow-sm pointer-events-none -translate-x-1/2"
            style={{ left: `${percentage}%` }}
          />
        </div>

        {/* Step & Time Counters */}
        <div className="flex items-center gap-2.5 font-mono text-xs tabular-nums text-fg-subtle shrink-0">
          <div className="flex items-center gap-1.5 bg-surface-2 px-2 py-0.5 rounded border border-line">
            <span className="text-[11px] text-fg-muted font-sans">Time:</span>
            <span className="text-fg font-medium">
              {(elapsedTimeMs / 1000).toFixed(1)}s
            </span>
            {compareMode && compareRun && isRoadMode && (
              <>
                <span className="text-fg-muted font-sans">vs</span>
                <span className="text-fg font-medium">
                  {(compareElapsedTimeMs / 1000).toFixed(1)}s
                </span>
              </>
            )}
          </div>

          <div className="flex items-center">
            {compareMode && compareRun && isRoadMode ? (
              <div className="flex items-center gap-1 text-[11px]">
                <span title="Primary algorithm steps" className="text-fg font-medium">
                  {Math.min(playbackIndex, primaryTotal).toLocaleString()}
                </span>
                <span className="text-fg-muted">/</span>
                <span>{primaryTotal.toLocaleString()}</span>
                <span className="text-fg-muted mx-1">|</span>
                <span title="Compare algorithm steps" className="text-fg font-medium">
                  {Math.min(comparePlaybackIndex, compareTotal).toLocaleString()}
                </span>
                <span className="text-fg-muted">/</span>
                <span>{compareTotal.toLocaleString()}</span>
                <span className="ml-1 text-[11px] font-sans">roads</span>
              </div>
            ) : (
              <div>
                <span>{currentCount.toLocaleString()}</span>
                <span className="mx-1">/</span>
                <span>{totalCount.toLocaleString()}</span>
                <span className="ml-1 text-[11px] font-sans">
                  {isRoadMode ? 'roads' : 'steps'}
                </span>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export default TimelineBar;
