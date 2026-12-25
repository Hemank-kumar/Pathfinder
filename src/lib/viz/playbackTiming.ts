import { PlaybackDurationPreset } from '@/domain/types';

export const AUTO_PLAYBACK_MIN_MS = 8000;
export const AUTO_PLAYBACK_MAX_MS = 15000;
export const FINAL_PATH_REVEAL_RESERVE_MS = 1400;
const NOMINAL_FPS = 60;

export interface AutoPlaybackPlan {
  targetTotalMs: number;
  targetExplorationMs: number;
  eventsPerFrame: number;
}

/**
 * Computes wall-clock exploration duration and nominal 60 FPS eventsPerFrame so
 * Auto playback finishes cleanly within 8-15 seconds regardless of event volume.
 */
export function computeAutoPlaybackPlan(
  maxEvents: number,
  hasFinalPath: boolean = true
): AutoPlaybackPlan {
  const safeEvents = Math.max(0, Math.floor(maxEvents));
  if (safeEvents === 0) {
    return {
      targetTotalMs: 0,
      targetExplorationMs: 0,
      eventsPerFrame: 1,
    };
  }

  const revealReserve = hasFinalPath ? FINAL_PATH_REVEAL_RESERVE_MS : 0;
  const scaleFactor = Math.min(1, Math.log10(Math.max(10, safeEvents)) / 5);
  const targetTotalMs = Math.round(9200 + scaleFactor * 4800);
  const targetExplorationMs = Math.max(
    AUTO_PLAYBACK_MIN_MS - revealReserve,
    Math.min(AUTO_PLAYBACK_MAX_MS - revealReserve, targetTotalMs - revealReserve)
  );

  const nominalFrames = (targetExplorationMs / 1000) * NOMINAL_FPS;
  const eventsPerFrame = Math.max(1, Math.ceil(safeEvents / Math.max(1, nominalFrames)));

  return {
    targetTotalMs,
    targetExplorationMs,
    eventsPerFrame,
  };
}

export function resolvePresetDurationMs(
  preset: PlaybackDurationPreset,
  customDurationSec: number,
  totalEvents: number,
  hasFinalPath: boolean
): number {
  switch (preset) {
    case 'quick_10s':
      return 10_000;
    case 'normal_30s':
      return 30_000;
    case 'detailed_60s':
      return 60_000;
    case 'deep_120s':
      return 120_000;
    case 'custom':
      return Math.max(2_000, Math.min(600_000, Math.round(customDurationSec * 1000)));
    case 'unrestricted':
    default:
      return computeAutoPlaybackPlan(totalEvents, hasFinalPath).targetTotalMs;
  }
}

export interface ElapsedPlaybackStep {
  nextIndex: number;
  nextActiveElapsedMs: number;
  finished: boolean;
}

/**
 * Computes exact target event index directly from active foreground elapsed time,
 * making animation duration immune to frame-rate fluctuations and FPS drops.
 */
export function advancePlaybackByElapsedTime(params: {
  totalEvents: number;
  currentIndex: number;
  activeElapsedMs: number;
  deltaMs: number;
  preset: PlaybackDurationPreset;
  customDurationSec: number;
  speedMultiplier: number;
  isInstant?: boolean;
  isAutoSpeed: boolean;
  eventsPerFrame: number;
  hasFinalPath: boolean;
}): ElapsedPlaybackStep {
  const {
    totalEvents,
    currentIndex,
    activeElapsedMs,
    deltaMs,
    preset,
    customDurationSec,
    speedMultiplier,
    isInstant = false,
    isAutoSpeed,
    eventsPerFrame,
    hasFinalPath,
  } = params;

  if (totalEvents <= 0 || currentIndex >= totalEvents) {
    return {
      nextIndex: totalEvents,
      nextActiveElapsedMs: activeElapsedMs,
      finished: true,
    };
  }

  if (isInstant) {
    return {
      nextIndex: totalEvents,
      nextActiveElapsedMs: activeElapsedMs + Math.max(0, deltaMs),
      finished: true,
    };
  }

  const nextActiveElapsedMs = activeElapsedMs + Math.max(0, deltaMs);
  const safeSpeed = Math.max(0.1, speedMultiplier);

  if (preset === 'unrestricted' && !isAutoSpeed) {
    // Frame-rate normalized user event rate when explicitly Unrestricted + manual slider
    const framesEquivalent = (deltaMs / 16.6667) * safeSpeed;
    const step = Math.max(1, Math.round(eventsPerFrame * framesEquivalent));
    const nextIndex = Math.min(totalEvents, currentIndex + step);
    return {
      nextIndex,
      nextActiveElapsedMs,
      finished: nextIndex >= totalEvents,
    };
  }

  const rawBaseMs = isAutoSpeed
    ? computeAutoPlaybackPlan(totalEvents, hasFinalPath).targetExplorationMs
    : Math.max(
        1_000,
        resolvePresetDurationMs(preset, customDurationSec, totalEvents, hasFinalPath) -
          (hasFinalPath ? FINAL_PATH_REVEAL_RESERVE_MS : 0)
      );

  // Avoid multi-second stalls on tiny 2-15 edge subgraphs while honoring real graphs in full
  const tinyGraphCapMs =
    preset === 'custom' ? rawBaseMs : Math.max(500, totalEvents * 220);
  const baseMs = Math.min(rawBaseMs, tinyGraphCapMs);

  const effectiveDurationMs = Math.max(400, baseMs / safeSpeed);
  const fraction = Math.min(1, Math.max(0, nextActiveElapsedMs / effectiveDurationMs));
  const targetIdx = Math.min(totalEvents, Math.max(currentIndex, Math.round(totalEvents * fraction)));

  return {
    nextIndex: targetIdx,
    nextActiveElapsedMs,
    finished: targetIdx >= totalEvents,
  };
}
