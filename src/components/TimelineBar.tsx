'use client';

import React from 'react';
import { useSimStore } from '@/store/useSimStore';
import { IconButton } from '@/components/ui';
import { Play, Pause, SkipBack, SkipForward, RotateCcw } from 'lucide-react';

export function TimelineBar() {
  const setStatus = useSimStore((s) => s.setStatus);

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
  const speedMultiplier = useSimStore((s) => s.speedMultiplier);
  const setSpeedMultiplier = useSimStore((s) => s.setSpeedMultiplier);
  const skipToResult = useSimStore((s) => s.skipToResult);
  const stepPlayback = useSimStore((s) => s.stepPlayback);

  const resetSimulation = useSimStore((s) => s.resetSimulation);

  const primaryTotal = graphRun ? graphRun.edgeIds.length : 0;
  const compareTotal = compareMode && compareRun ? compareRun.edgeIds.length : 0;
  const totalCount = Math.max(primaryTotal, compareTotal);

  const currentCount =
    compareMode && compareRun
      ? Math.max(playbackIndex, comparePlaybackIndex)
      : playbackIndex;

  const hasEvents = totalCount > 0;

  const handleTogglePlay = () => {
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
  };

  const handleStepBack = () => {
    stepPlayback(-1);
  };

  const handleStepForward = () => {
    stepPlayback(1);
  };

  const handleScrub = (newVal: number) => {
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
          aria-label={isPlaying ? 'Pause playback' : 'Play animation'}
          tooltip={isPlaying ? 'Pause (Space)' : 'Play (Space)'}
          icon={isPlaying ? <Pause size={18} /> : <Play size={18} />}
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

        <button
          type="button"
          onClick={skipToResult}
          disabled={!hasEvents || currentCount >= totalCount}
          className="ml-1 px-2.5 py-1 text-xs font-medium rounded border border-line bg-surface-2 hover:bg-surface-3 text-fg-muted hover:text-fg disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
        >
          Skip to result
        </button>
      </div>

      {/* Scrubber slider */}
      <div className="flex-1 flex items-center gap-3 min-w-0">
        <div className="relative flex-1 flex items-center h-4">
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

        {/* Step & Time Counters + Speed Control */}
        <div className="flex items-center gap-2.5 font-mono text-xs tabular-nums text-fg-subtle shrink-0">
          <div className="hidden md:flex items-center gap-1 bg-surface-2 px-1.5 py-0.5 rounded border border-line font-sans">
            <label htmlFor="timeline-speed" className="text-[10px] text-fg-muted">
              Speed:
            </label>
            <select
              id="timeline-speed"
              aria-label="Playback speed multiplier"
              value={String(speedMultiplier)}
              onChange={(e) => {
                const v = e.target.value;
                if (v === 'instant') {
                  setSpeedMultiplier('instant');
                  if (hasEvents) skipToResult();
                } else {
                  setSpeedMultiplier(Number(v));
                }
              }}
              className="bg-transparent text-[11px] font-mono text-fg focus:outline-none cursor-pointer"
            >
              <option value="0.25">0.25x</option>
              <option value="0.5">0.5x</option>
              <option value="1">1x</option>
              <option value="2">2x</option>
              <option value="5">5x</option>
              <option value="10">10x</option>
              <option value="instant">Instant</option>
            </select>
          </div>

          <div className="flex items-center gap-1.5 bg-surface-2 px-2 py-0.5 rounded border border-line">
            <span className="text-[11px] text-fg-muted font-sans">Active:</span>
            <span className="text-fg font-medium">
              {(elapsedTimeMs / 1000).toFixed(1)}s
            </span>
            {compareMode && compareRun && (
              <>
                <span className="text-fg-muted font-sans">vs</span>
                <span className="text-fg font-medium">
                  {(compareElapsedTimeMs / 1000).toFixed(1)}s
                </span>
              </>
            )}
          </div>

          <div className="flex items-center">
            {compareMode && compareRun ? (
              <div className="flex items-center gap-1 text-[11px]">
                <span title="Primary recorded events" className="text-fg font-medium">
                  {Math.min(playbackIndex, primaryTotal).toLocaleString()}
                </span>
                <span className="text-fg-muted">/</span>
                <span>{primaryTotal.toLocaleString()}</span>
                <span className="text-fg-muted mx-1">|</span>
                <span title="Compare recorded events" className="text-fg font-medium">
                  {Math.min(comparePlaybackIndex, compareTotal).toLocaleString()}
                </span>
                <span className="text-fg-muted">/</span>
                <span>{compareTotal.toLocaleString()}</span>
                <span className="ml-1 text-[11px] font-sans">events</span>
              </div>
            ) : (
              <div className="flex items-center gap-1.5 text-[11px]">
                <span>
                  <strong className="text-fg">{currentCount.toLocaleString()}</strong> /{' '}
                  {totalCount.toLocaleString()} <span className="font-sans">events</span>
                </span>
                {graphRun && (
                  <span className="hidden sm:inline text-fg-muted font-sans">
                    ({graphRun.exploredEdgeCount.toLocaleString()} unique roads)
                  </span>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export default TimelineBar;
