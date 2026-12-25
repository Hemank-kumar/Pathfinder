'use client';

import React, { useEffect, useRef, useCallback } from 'react';
import { useMap } from 'react-leaflet';
import L from 'leaflet';
import { useSimStore } from '@/store/useSimStore';
import { getCanvasThemeColors } from '@/lib/utils/theme';
import {
  ProjectedGeometry,
  projectGraphEdges,
  drawBaseRoadNetwork,
  drawBatchedEdges,
  drawPartialProjectedEdge,
  drawJunctionPulse,
  drawNodeMarker,
} from '@/lib/viz/explorationRenderer';
import {
  computeEdgeExplorationStates,
  resolveEdgeRenderCategory,
} from '@/domain/routing/edgeExplorationState';
import { drawRoadFinalPath } from '@/lib/viz/drawFinalPath';
import { GraphRun } from '@/lib/algorithms/graphVersions';
import { ReplayCheckpointManager } from '@/rendering/replay/checkpointManager';

interface RoadExplorationCanvasProps {
  customRun?: GraphRun | null;
  label?: string;
  isSecondary?: boolean;
}

interface JunctionPulse {
  nodeId: number;
  startedAt: number;
  isReverse?: boolean;
}

const FRONTIER_WINDOW = 50;
const FRONTIER_REVEAL_MS = 160;
const PULSE_DURATION_MS = 600;
const MAX_ACTIVE_PULSES = 160;

const REVERSE_VISITED_COLOR = '#8b5cf6'; // Violet explored edges from End
const REVERSE_FRONTIER_COLOR = '#d946ef'; // Magenta active frontier from End
const BLENDED_BRIDGE_COLOR = '#06b6d4'; // Cyan edges reached from both sides
const MEETING_HIGHLIGHT_COLOR = '#22d3ee'; // Bright cyan highlight for meeting edge/node

export function RoadExplorationCanvas({
  customRun,
  label,
  isSecondary = false,
}: RoadExplorationCanvasProps) {
  const map = useMap();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  // Store bindings
  const roadGraph = useSimStore((s) => s.roadGraph);
  const mainRun = useSimStore((s) => s.graphRun);
  const compareRun = useSimStore((s) => s.compareRun);
  const run = customRun !== undefined ? customRun : isSecondary ? compareRun : mainRun;

  const status = useSimStore((s) => s.status);
  const isPlaying = useSimStore((s) => s.isPlaying);

  const playbackIndex = useSimStore((s) =>
    isSecondary ? s.comparePlaybackIndex : s.playbackIndex
  );
  const pathRevealProgress = useSimStore((s) =>
    isSecondary ? s.comparePathRevealProgress : s.pathRevealProgress
  );
  const setPathRevealProgress = useSimStore((s) =>
    isSecondary ? s.setComparePathRevealProgress : s.setPathRevealProgress
  );
  const isCompleted = useSimStore((s) =>
    isSecondary ? s.compareCompleted : s.primaryCompleted
  );
  const elapsedTime = useSimStore((s) =>
    isSecondary ? s.compareElapsedTimeMs : s.elapsedTimeMs
  );

  const startCoord = useSimStore((s) => s.startCoord);
  const endCoord = useSimStore((s) => s.endCoord);
  const startNodeId = useSimStore((s) => s.startNodeId);
  const endNodeId = useSimStore((s) => s.endNodeId);

  const darkMode = useSimStore((s) => s.darkMode);
  const colorBlindPalette = useSimStore((s) => s.colorBlindPalette);
  const showFinalPath = useSimStore((s) => s.showFinalPath);
  const explorationDirection = useSimStore((s) => s.explorationDirection);

  // Internal projection and render tracking (refs avoid listener rebinds at 60 Hz)
  const projectedRef = useRef<ProjectedGeometry | null>(null);
  const lastProcessedIndexRef = useRef<number>(0);
  const playbackIndexRef = useRef<number>(playbackIndex);
  const isPlayingRef = useRef<boolean>(isPlaying);
  const pathRevealProgressRef = useRef<number>(pathRevealProgress);
  const isCompletedRef = useRef<boolean>(isCompleted);

  const eventStartTimesRef = useRef<Map<number, number>>(new Map());
  const seenPulseNodesRef = useRef<Set<number>>(new Set());
  const activePulsesRef = useRef<JunctionPulse[]>([]);
  const fxRafRef = useRef<number | null>(null);

  const revealAnimRef = useRef<number | null>(null);
  const revealTimerRef = useRef<NodeJS.Timeout | null>(null);
  const isRevealingRef = useRef<boolean>(false);
  const revealedRunRef = useRef<GraphRun | null>(null);
  const checkpointMgrRef = useRef<ReplayCheckpointManager | null>(null);

  useEffect(() => {
    playbackIndexRef.current = playbackIndex;
  }, [playbackIndex]);

  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);

  useEffect(() => {
    pathRevealProgressRef.current = pathRevealProgress;
  }, [pathRevealProgress]);

  useEffect(() => {
    isCompletedRef.current = isCompleted;
  }, [isCompleted]);

  // Reset reveal tracking when the active run changes
  useEffect(() => {
    if (revealedRunRef.current !== run) {
      revealedRunRef.current = null;
      isRevealingRef.current = false;
      lastProcessedIndexRef.current = 0;
      eventStartTimesRef.current.clear();
      seenPulseNodesRef.current.clear();
      activePulsesRef.current = [];
      if (fxRafRef.current) {
        cancelAnimationFrame(fxRafRef.current);
        fxRafRef.current = null;
      }
      if (revealTimerRef.current) {
        clearTimeout(revealTimerRef.current);
        revealTimerRef.current = null;
      }
      if (revealAnimRef.current) {
        cancelAnimationFrame(revealAnimRef.current);
        revealAnimRef.current = null;
      }
      checkpointMgrRef.current?.clear();
    }
  }, [run]);

  useEffect(() => {
    const mgr = new ReplayCheckpointManager(2500, 10);
    checkpointMgrRef.current = mgr;
    return () => {
      mgr.clear();
      if (checkpointMgrRef.current === mgr) {
        checkpointMgrRef.current = null;
      }
    };
  }, []);

  const recomputeProjection = useCallback(() => {
    if (!roadGraph || roadGraph.edgeCount === 0 || !map) {
      projectedRef.current = null;
      return;
    }

    const dpr = window.devicePixelRatio || 1;
    const projectFn = (lat: number, lng: number) => {
      const pt = map.latLngToContainerPoint(L.latLng(lat, lng));
      return { x: pt.x, y: pt.y };
    };

    projectedRef.current = projectGraphEdges(roadGraph, projectFn, dpr);
  }, [map, roadGraph]);

  const updateCanvasDimensions = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || !map) return;

    const size = map.getSize();
    const dpr = window.devicePixelRatio || 1;

    canvas.width = Math.round(size.x * dpr);
    canvas.height = Math.round(size.y * dpr);
    canvas.style.width = `${size.x}px`;
    canvas.style.height = `${size.y}px`;

    recomputeProjection();
  }, [map, recomputeProjection]);

  const drawMarkers = useCallback(
    (ctx: CanvasRenderingContext2D, dpr: number) => {
      if (!roadGraph) return;
      const colors = getCanvasThemeColors();

      if (startNodeId !== null && startNodeId < roadGraph.nodeCount) {
        const pt = map.latLngToContainerPoint(
          L.latLng(roadGraph.nodeLats[startNodeId], roadGraph.nodeLngs[startNodeId])
        );
        drawNodeMarker(ctx, pt.x, pt.y, colors.start, colors.surface, 7, dpr);
      } else if (startCoord) {
        const pt = map.latLngToContainerPoint(L.latLng(startCoord.lat, startCoord.lng));
        drawNodeMarker(ctx, pt.x, pt.y, colors.start, colors.surface, 7, dpr);
      }

      if (endNodeId !== null && endNodeId < roadGraph.nodeCount) {
        const pt = map.latLngToContainerPoint(
          L.latLng(roadGraph.nodeLats[endNodeId], roadGraph.nodeLngs[endNodeId])
        );
        if ((run?.explorationDirection ?? explorationDirection) === 'reverse') {
          drawJunctionPulse(ctx, pt.x, pt.y, 11, 0.9, REVERSE_FRONTIER_COLOR, dpr);
        }
        drawNodeMarker(ctx, pt.x, pt.y, colors.end, colors.surface, 7, dpr);
      } else if (endCoord) {
        const pt = map.latLngToContainerPoint(L.latLng(endCoord.lat, endCoord.lng));
        if ((run?.explorationDirection ?? explorationDirection) === 'reverse') {
          drawJunctionPulse(ctx, pt.x, pt.y, 11, 0.9, REVERSE_FRONTIER_COLOR, dpr);
        }
        drawNodeMarker(ctx, pt.x, pt.y, colors.end, colors.surface, 7, dpr);
      }
    },
    [roadGraph, map, startNodeId, endNodeId, startCoord, endCoord, run, explorationDirection]
  );

  // Full canvas redraw up to a specific event index (checkpoints capture ONLY complete edges)
  const fullRedraw = useCallback(
    (upToIndex: number, pathProgress: number = 0): boolean => {
      const canvas = canvasRef.current;
      if (!canvas || !roadGraph) return false;

      const ctx = canvas.getContext('2d');
      if (!ctx) return false;

      const dpr = window.devicePixelRatio || 1;
      const colors = getCanvasThemeColors();
      const viewport = { width: canvas.width, height: canvas.height };
      const zoom = map.getZoom();
      const now = performance.now();

      ctx.clearRect(0, 0, canvas.width, canvas.height);

      if (!projectedRef.current) {
        recomputeProjection();
      }
      const projected = projectedRef.current;
      if (!projected) return false;

      const cpKey = `${canvas.width}x${canvas.height}|${darkMode}|${colorBlindPalette}|${zoom}`;
      const cpMgr = checkpointMgrRef.current;
      cpMgr?.syncContextKey(cpKey);

      const count = run && upToIndex > 0 ? Math.min(upToIndex, run.edgeIds.length) : 0;
      const isAtEnd = run ? count >= run.edgeIds.length : false;
      const frontierStart = isAtEnd ? count : Math.max(0, count - FRONTIER_WINDOW);

      // Restore nearest checkpoint strictly at or before settled frontierStart (never partial edges)
      const nearestCp = run && frontierStart > 0 ? cpMgr?.findNearestBefore(frontierStart) : null;

      const paintSettledSlice = (startIdx: number, endIdx: number) => {
        if (!run || endIdx <= startIdx) return;
        const dirs = run.directions;
        if (!dirs) {
          const fallbackColor =
            run.explorationDirection === 'reverse' ? REVERSE_VISITED_COLOR : colors.visited;
          drawBatchedEdges(ctx, run.edgeIds, startIdx, endIdx, projected, fallbackColor, 1.8, dpr, viewport);
          return;
        }
        const fwdSlice: number[] = [];
        const revSlice: number[] = [];
        for (let i = startIdx; i < endIdx; i++) {
          if (dirs[i] === 1) revSlice.push(run.edgeIds[i]);
          else fwdSlice.push(run.edgeIds[i]);
        }
        if (fwdSlice.length > 0) {
          drawBatchedEdges(ctx, fwdSlice, 0, fwdSlice.length, projected, colors.visited, 1.8, dpr, viewport);
        }
        if (revSlice.length > 0) {
          drawBatchedEdges(ctx, revSlice, 0, revSlice.length, projected, REVERSE_VISITED_COLOR, 1.8, dpr, viewport);
        }
      };

      if (nearestCp) {
        ctx.drawImage(nearestCp.canvas, 0, 0);
        paintSettledSlice(nearestCp.index, frontierStart);
      } else {
        drawBaseRoadNetwork(ctx, roadGraph, projected, colors.road, dpr, viewport, zoom);
        paintSettledSlice(0, frontierStart);
      }

      // Capture checkpoint ONLY on clean settled canvas state (before partials, blends & pulses)
      if (run && !isAtEnd && frontierStart > 0) {
        cpMgr?.maybeCapture(canvas, frontierStart);
      }

      // Per-edge directional state overlay for dual-explored & meeting edges
      if (run && count > 0) {
        const edgeStates = computeEdgeExplorationStates(run, count, FRONTIER_WINDOW, false);
        const meetEdgeId = run.meetingEdge ?? -1;
        const blendedEdges: number[] = [];
        const meetingEdges: number[] = [];
        edgeStates.forEach((st, eid) => {
          const cat = resolveEdgeRenderCategory(eid, st, meetEdgeId);
          if (cat === 'meeting') meetingEdges.push(eid);
          else if (cat === 'blended') blendedEdges.push(eid);
        });
        if (blendedEdges.length > 0) {
          drawBatchedEdges(ctx, blendedEdges, 0, blendedEdges.length, projected, BLENDED_BRIDGE_COLOR, 2.2, dpr, viewport);
        }
        if (meetingEdges.length > 0) {
          drawBatchedEdges(ctx, meetingEdges, 0, meetingEdges.length, projected, MEETING_HIGHLIGHT_COLOR, 3.4, dpr, viewport);
        }
      }

      // Draw active frontier window with progressive polyline interpolation & directional colors
      let hasActivePartials = false;
      if (run && !isAtEnd && count > frontierStart) {
        for (let idx = frontierStart; idx < count; idx++) {
          const eid = run.edgeIds[idx];
          const baseFrac = run.edgeFractions ? run.edgeFractions[idx] : 1.0;
          let animFrac = 1.0;

          if (isPlayingRef.current) {
            const startedAt = eventStartTimesRef.current.get(idx);
            if (startedAt !== undefined) {
              animFrac = Math.min(1.0, Math.max(0.08, (now - startedAt) / FRONTIER_REVEAL_MS));
              if (animFrac < 0.999) hasActivePartials = true;
            }
          } else {
            const windowSpan = Math.max(1, count - frontierStart);
            const relPos = (idx - frontierStart + 1) / windowSpan;
            animFrac = Math.max(0.25, 1.0 - (relPos - 0.1) * 0.45);
          }

          const effectiveFrac = Math.min(1.0, Math.max(0.08, baseFrac * animFrac));
          const fromNode = run.fromNodes[idx];
          const reverseGeom =
            fromNode >= 0 &&
            roadGraph.edgeFrom[eid] !== fromNode &&
            roadGraph.edgeTo[eid] === fromNode;
          const isReverseDir = run.directions
            ? run.directions[idx] === 1
            : run.explorationDirection === 'reverse';

          drawPartialProjectedEdge(
            ctx,
            eid,
            effectiveFrac,
            projected,
            isReverseDir ? REVERSE_FRONTIER_COLOR : colors.frontier,
            2.5,
            dpr,
            viewport,
            reverseGeom
          );
        }
      }

      // Draw expanding junction pulses (radius 3 -> 10px, alpha 0.8 -> 0, ~600ms)
      let hasActivePulses = false;
      if (activePulsesRef.current.length > 0) {
        const surviving: JunctionPulse[] = [];
        for (let i = 0; i < activePulsesRef.current.length; i++) {
          const pulse = activePulsesRef.current[i];
          const elapsed = now - pulse.startedAt;
          if (elapsed < PULSE_DURATION_MS && pulse.nodeId < roadGraph.nodeCount) {
            const t = Math.max(0, elapsed / PULSE_DURATION_MS);
            const radius = 3 + 7 * t;
            const alpha = 0.8 * (1 - t);
            const pt = map.latLngToContainerPoint(
              L.latLng(roadGraph.nodeLats[pulse.nodeId], roadGraph.nodeLngs[pulse.nodeId])
            );
            drawJunctionPulse(
              ctx,
              pt.x,
              pt.y,
              radius,
              alpha,
              pulse.isReverse ? REVERSE_FRONTIER_COLOR : colors.frontier,
              dpr
            );
            surviving.push(pulse);
            hasActivePulses = true;
          }
        }
        activePulsesRef.current = surviving;
      }

      // Highlight meeting intersection node when bidirectional waves meet
      if (
        run &&
        run.explorationDirection === 'bidirectional' &&
        run.meetingNode !== undefined &&
        run.meetingNode >= 0 &&
        run.meetingNode < roadGraph.nodeCount &&
        isAtEnd
      ) {
        const mPt = map.latLngToContainerPoint(
          L.latLng(roadGraph.nodeLats[run.meetingNode], roadGraph.nodeLngs[run.meetingNode])
        );
        drawJunctionPulse(ctx, mPt.x, mPt.y, 12, 0.95, MEETING_HIGHLIGHT_COLOR, dpr);
        drawJunctionPulse(ctx, mPt.x, mPt.y, 7, 0.95, colors.frontier, dpr);
      }

      // Final path overlay (skipped gracefully when pathEdges is empty, e.g. Full Network Sweep)
      const effectivePathProgress =
        pathProgress > 0
          ? pathProgress
          : isCompletedRef.current || (run ? upToIndex >= run.edgeIds.length : false)
          ? 1.0
          : 0;

      if (run && run.found && run.pathEdges.length > 0 && effectivePathProgress > 0) {
        drawRoadFinalPath(ctx, run.pathEdges, projected, {
          progress: effectivePathProgress,
          colors,
          dpr,
          showPath: showFinalPath,
        });
      }

      // Start and End node markers on top
      drawMarkers(ctx, dpr);
      return hasActivePartials || hasActivePulses;
    },
    [roadGraph, run, map, darkMode, colorBlindPalette, recomputeProjection, showFinalPath, drawMarkers]
  );

  // Hook Leaflet events once per map/graph lifecycle (NOT on every playbackIndex tick)
  useEffect(() => {
    if (!map) return;

    const onZoomStart = () => {
      const canvas = canvasRef.current;
      if (canvas) canvas.style.opacity = '0';
    };

    const onZoomEnd = () => {
      const canvas = canvasRef.current;
      if (canvas) canvas.style.opacity = '1';
      updateCanvasDimensions();
      fullRedraw(playbackIndexRef.current, pathRevealProgressRef.current);
    };

    const onMoveEnd = () => {
      updateCanvasDimensions();
      fullRedraw(playbackIndexRef.current, pathRevealProgressRef.current);
    };

    const onResize = () => {
      updateCanvasDimensions();
      fullRedraw(playbackIndexRef.current, pathRevealProgressRef.current);
    };

    map.on('zoomstart', onZoomStart);
    map.on('zoomend', onZoomEnd);
    map.on('moveend', onMoveEnd);
    map.on('resize', onResize);

    updateCanvasDimensions();
    fullRedraw(playbackIndexRef.current, pathRevealProgressRef.current);

    return () => {
      map.off('zoomstart', onZoomStart);
      map.off('zoomend', onZoomEnd);
      map.off('moveend', onMoveEnd);
      map.off('resize', onResize);
    };
  }, [map, updateCanvasDimensions, fullRedraw]);

  // Handle Map Interaction Lock on Run
  useEffect(() => {
    if (!map) return;
    if (status === 'running' && isPlaying) {
      map.dragging.disable();
      map.scrollWheelZoom.disable();
      map.doubleClickZoom.disable();
    } else {
      map.dragging.enable();
      map.scrollWheelZoom.enable();
      map.doubleClickZoom.enable();
    }
  }, [map, status, isPlaying]);

  // Fit map bounds on Run start
  useEffect(() => {
    if (status === 'running' && playbackIndex === 0 && roadGraph && map) {
      const { south, west, north, east } = roadGraph.bounds;
      map.fitBounds(
        [
          [south, west],
          [north, east],
        ],
        { padding: [30, 30], maxZoom: 17, animate: true }
      );
    }
  }, [status, playbackIndex, roadGraph, map]);

  // Redraw when theme, palette, or visibility settings change
  useEffect(() => {
    fullRedraw(playbackIndexRef.current, pathRevealProgressRef.current);
  }, [darkMode, colorBlindPalette, showFinalPath, fullRedraw]);

  // Exploration & junction pulse rendering loop
  useEffect(() => {
    if (!run || !roadGraph) {
      fullRedraw(0, 0);
      return;
    }

    const curr = Math.min(playbackIndex, run.edgeIds.length);
    const prev = lastProcessedIndexRef.current;

    if (curr === 0) {
      eventStartTimesRef.current.clear();
      seenPulseNodesRef.current.clear();
      activePulsesRef.current = [];
    } else if (curr < prev) {
      // Backward scrub: trim future timestamps cleanly
      for (const k of eventStartTimesRef.current.keys()) {
        if (k >= curr) eventStartTimesRef.current.delete(k);
      }
      activePulsesRef.current = [];
    } else if (curr > prev) {
      const now = performance.now();
      const stampStart = Math.max(prev, curr - FRONTIER_WINDOW);
      for (let i = stampStart; i < curr; i++) {
        if (!eventStartTimesRef.current.has(i)) {
          eventStartTimesRef.current.set(i, now);
        }
      }
      // Keep timestamp cache bounded to frontier + small margin
      const pruneBefore = Math.max(0, curr - FRONTIER_WINDOW - 64);
      for (const k of eventStartTimesRef.current.keys()) {
        if (k < pruneBefore) eventStartTimesRef.current.delete(k);
      }

      // Queue expanding junction pulses when a node is first settled / expanded from
      for (let i = Math.max(0, prev); i < curr; i++) {
        const fromNode = run.fromNodes[i];
        if (
          fromNode >= 0 &&
          fromNode < roadGraph.nodeCount &&
          !seenPulseNodesRef.current.has(fromNode)
        ) {
          seenPulseNodesRef.current.add(fromNode);
          const isReversePulse = run.directions
            ? run.directions[i] === 1
            : run.explorationDirection === 'reverse';
          activePulsesRef.current.push({ nodeId: fromNode, startedAt: now, isReverse: isReversePulse });
          if (activePulsesRef.current.length > MAX_ACTIVE_PULSES) {
            activePulsesRef.current.shift();
          }
        }
      }
    }

    lastProcessedIndexRef.current = curr;

    const needsMoreFx = fullRedraw(curr, pathRevealProgressRef.current);

    if (needsMoreFx && !fxRafRef.current) {
      const stepFx = () => {
        fxRafRef.current = null;
        const stillNeeds = fullRedraw(
          playbackIndexRef.current,
          pathRevealProgressRef.current
        );
        if (stillNeeds) {
          fxRafRef.current = requestAnimationFrame(stepFx);
        }
      };
      fxRafRef.current = requestAnimationFrame(stepFx);
    }
  }, [playbackIndex, run, roadGraph, isPlaying, fullRedraw]);

  // Cleanup FX animation frame on unmount
  useEffect(() => {
    return () => {
      if (fxRafRef.current) {
        cancelAnimationFrame(fxRafRef.current);
        fxRafRef.current = null;
      }
    };
  }, []);

  // Final path reveal animation when this specific run finishes exploration
  useEffect(() => {
    if (!run || !run.found || playbackIndex < run.edgeIds.length) return;
    if (pathRevealProgress >= 1.0 || isRevealingRef.current || revealedRunRef.current === run) {
      return;
    }

    // Full-network sweep completes with found=true and empty pathEdges (no final-path reveal)
    if (run.pathEdges.length === 0) {
      revealedRunRef.current = run;
      setPathRevealProgress(1.0);
      if (!isSecondary) {
        useSimStore.getState().setFinalPathProgress(1.0);
      }
      return;
    }

    isRevealingRef.current = true;
    revealedRunRef.current = run;
    if (revealTimerRef.current) clearTimeout(revealTimerRef.current);
    if (revealAnimRef.current) cancelAnimationFrame(revealAnimRef.current);

    revealTimerRef.current = setTimeout(() => {
      let startTs: number | null = null;
      const duration = 1200;

      const stepAnim = (ts: number) => {
        if (!startTs) startTs = ts;
        const elapsed = ts - startTs;
        const p = Math.min(1.0, elapsed / duration);

        fullRedraw(run.edgeIds.length, p);

        if (p < 1.0) {
          revealAnimRef.current = requestAnimationFrame(stepAnim);
        } else {
          revealAnimRef.current = null;
          isRevealingRef.current = false;
          setPathRevealProgress(1.0);
          if (!isSecondary) {
            useSimStore.getState().setFinalPathProgress(1.0);
          }
        }
      };

      revealAnimRef.current = requestAnimationFrame(stepAnim);
    }, 200);

    return () => {
      if (revealTimerRef.current) clearTimeout(revealTimerRef.current);
      if (revealAnimRef.current) cancelAnimationFrame(revealAnimRef.current);
      isRevealingRef.current = false;
    };
  }, [playbackIndex, run, isSecondary, fullRedraw, setPathRevealProgress, pathRevealProgress]);

  return (
    <div
      className="absolute inset-0 pointer-events-none z-[450]"
      style={{ overflow: 'hidden' }}
    >
      <canvas
        ref={canvasRef}
        className="block transition-opacity duration-150"
        style={{ pointerEvents: 'none' }}
      />
      {label && (
        <div className="absolute top-3 left-3 bg-surface border border-line px-3 py-2 rounded-md text-xs font-medium text-fg shadow-sm pointer-events-auto space-y-1.5 min-w-[200px]">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-fg tracking-tight">{label}</span>
            {run && (
              <span
                className={`text-[10px] px-2 py-0.5 rounded-full font-medium ${
                  isCompleted
                    ? run.found
                      ? 'bg-success-bg text-success border border-success/20'
                      : 'bg-danger-bg text-danger border border-danger/20'
                    : status === 'running'
                    ? 'bg-surface-2 text-fg border border-line-strong'
                    : 'bg-surface-2 text-fg-subtle border border-line'
                }`}
              >
                {isCompleted
                  ? run.found
                    ? 'Path found'
                    : 'No path'
                  : status === 'running'
                  ? 'Searching...'
                  : 'Ready'}
              </span>
            )}
          </div>
          {run && (
            <div className="flex items-center justify-between text-[11px] font-mono text-fg-muted pt-1 border-t border-line">
              <span>
                Roads: <strong className="text-fg">{Math.min(playbackIndex, run.edgeIds.length).toLocaleString()}</strong> / {run.edgeIds.length.toLocaleString()}
              </span>
              <span>
                Time: <strong className="text-fg">{(elapsedTime / 1000).toFixed(2)}s</strong>
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
