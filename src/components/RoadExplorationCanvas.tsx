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
  drawNodeMarker,
} from '@/lib/viz/explorationRenderer';
import { drawRoadFinalPath } from '@/lib/viz/drawFinalPath';
import { GraphRun } from '@/lib/algorithms/graphVersions';
import { ReplayCheckpointManager } from '@/rendering/replay/checkpointManager';

interface RoadExplorationCanvasProps {
  customRun?: GraphRun | null;
  label?: string;
  isSecondary?: boolean;
}

const FRONTIER_WINDOW = 25;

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

  // Internal projection and render tracking (refs avoid listener rebinds at 60 Hz)
  const projectedRef = useRef<ProjectedGeometry | null>(null);
  const lastDrawnIndexRef = useRef<number>(0);
  const lastFrontierRangeRef = useRef<{ start: number; end: number }>({ start: 0, end: 0 });
  const playbackIndexRef = useRef<number>(playbackIndex);
  const pathRevealProgressRef = useRef<number>(pathRevealProgress);
  const isCompletedRef = useRef<boolean>(isCompleted);

  const revealAnimRef = useRef<number | null>(null);
  const revealTimerRef = useRef<NodeJS.Timeout | null>(null);
  const isRevealingRef = useRef<boolean>(false);
  const revealedRunRef = useRef<GraphRun | null>(null);
  const checkpointMgrRef = useRef<ReplayCheckpointManager | null>(null);

  useEffect(() => {
    playbackIndexRef.current = playbackIndex;
  }, [playbackIndex]);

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
      lastDrawnIndexRef.current = 0;
      lastFrontierRangeRef.current = { start: 0, end: 0 };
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
        drawNodeMarker(ctx, pt.x, pt.y, colors.end, colors.surface, 7, dpr);
      } else if (endCoord) {
        const pt = map.latLngToContainerPoint(L.latLng(endCoord.lat, endCoord.lng));
        drawNodeMarker(ctx, pt.x, pt.y, colors.end, colors.surface, 7, dpr);
      }
    },
    [roadGraph, map, startNodeId, endNodeId, startCoord, endCoord]
  );

  // Full canvas redraw up to a specific event index
  const fullRedraw = useCallback(
    (upToIndex: number, pathProgress: number = 0) => {
      const canvas = canvasRef.current;
      if (!canvas || !roadGraph) return;

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const dpr = window.devicePixelRatio || 1;
      const colors = getCanvasThemeColors();
      const viewport = { width: canvas.width, height: canvas.height };
      const zoom = map.getZoom();

      ctx.clearRect(0, 0, canvas.width, canvas.height);

      if (!projectedRef.current) {
        recomputeProjection();
      }
      const projected = projectedRef.current;
      if (!projected) return;

      const cpKey = `${canvas.width}x${canvas.height}|${darkMode}|${colorBlindPalette}|${zoom}`;
      const cpMgr = checkpointMgrRef.current;
      cpMgr?.syncContextKey(cpKey);

      const nearestCp = run && upToIndex > 0 ? cpMgr?.findNearestBefore(upToIndex) : null;

      if (nearestCp) {
        ctx.drawImage(nearestCp.canvas, 0, 0);
        const startIdx = nearestCp.index;
        const count = Math.min(upToIndex, run!.edgeIds.length);
        const isAtEnd = count >= run!.edgeIds.length;
        const frontierStart = isAtEnd ? count : Math.max(0, count - FRONTIER_WINDOW);

        if (frontierStart > startIdx) {
          drawBatchedEdges(ctx, run!.edgeIds, startIdx, frontierStart, projected, colors.visited, 1.8, dpr, viewport);
        }
        if (!isAtEnd && count > frontierStart) {
          drawBatchedEdges(ctx, run!.edgeIds, frontierStart, count, projected, colors.frontier, 2.5, dpr, viewport);
          lastFrontierRangeRef.current = { start: frontierStart, end: count };
        } else {
          lastFrontierRangeRef.current = { start: count, end: count };
        }
      } else {
        // 1. Base faint road network (viewport culled)
        drawBaseRoadNetwork(ctx, roadGraph, projected, colors.road, dpr, viewport, zoom);

        // 2. Explored edges up to upToIndex
        if (run && upToIndex > 0) {
          const count = Math.min(upToIndex, run.edgeIds.length);
          const isAtEnd = count >= run.edgeIds.length;
          const frontierStart = isAtEnd ? count : Math.max(0, count - FRONTIER_WINDOW);

          if (frontierStart > 0) {
            drawBatchedEdges(ctx, run.edgeIds, 0, frontierStart, projected, colors.visited, 1.8, dpr, viewport);
          }

          if (!isAtEnd && count > frontierStart) {
            drawBatchedEdges(ctx, run.edgeIds, frontierStart, count, projected, colors.frontier, 2.5, dpr, viewport);
            lastFrontierRangeRef.current = { start: frontierStart, end: count };
          } else {
            lastFrontierRangeRef.current = { start: count, end: count };
          }
        } else {
          lastFrontierRangeRef.current = { start: 0, end: 0 };
        }
      }

      // 3. Final path if revealed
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

      // 4. Start and End node markers on top
      drawMarkers(ctx, dpr);

      lastDrawnIndexRef.current = upToIndex;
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

  // Incremental exploration drawing loop
  useEffect(() => {
    if (!run) {
      fullRedraw(0, 0);
      return;
    }

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const colors = getCanvasThemeColors();

    if (playbackIndex < lastDrawnIndexRef.current || playbackIndex === 0) {
      fullRedraw(playbackIndex, pathRevealProgressRef.current);
      return;
    }

    if (playbackIndex > lastDrawnIndexRef.current) {
      const projected = projectedRef.current;
      if (!projected) {
        fullRedraw(playbackIndex, pathRevealProgressRef.current);
        return;
      }

      const prev = lastDrawnIndexRef.current;
      const curr = Math.min(playbackIndex, run.edgeIds.length);
      const isAtEnd = curr >= run.edgeIds.length;
      const viewport = { width: canvas.width, height: canvas.height };
      const cpMgr = checkpointMgrRef.current;
      cpMgr?.syncContextKey(`${canvas.width}x${canvas.height}|${darkMode}|${colorBlindPalette}|${map.getZoom()}`);

      // 1. Repaint previously highlighted frontier window into visited color
      const prevFrontier = lastFrontierRangeRef.current;
      if (prevFrontier.end > prevFrontier.start) {
        drawBatchedEdges(
          ctx,
          run.edgeIds,
          prevFrontier.start,
          prevFrontier.end,
          projected,
          colors.visited,
          1.8,
          dpr,
          viewport
        );
      }

      // 2. Draw newly explored edges in visited color
      if (curr > prev) {
        drawBatchedEdges(ctx, run.edgeIds, prev, curr, projected, colors.visited, 1.8, dpr, viewport);
      }

      // Capture periodic replay checkpoint BEFORE drawing temporary amber frontier highlights
      if (!isAtEnd) {
        cpMgr?.maybeCapture(canvas, curr);
      }

      // 3. Highlight newest edges in frontier color while playback is in progress
      if (!isAtEnd) {
        const frontierStart = Math.max(0, curr - FRONTIER_WINDOW);
        if (curr > frontierStart) {
          drawBatchedEdges(ctx, run.edgeIds, frontierStart, curr, projected, colors.frontier, 2.5, dpr, viewport);
          lastFrontierRangeRef.current = { start: frontierStart, end: curr };
        }
      } else {
        lastFrontierRangeRef.current = { start: curr, end: curr };
      }

      // Keep markers crisp above newly drawn edges
      drawMarkers(ctx, dpr);
      lastDrawnIndexRef.current = curr;
    }
  }, [playbackIndex, run, fullRedraw, drawMarkers, darkMode, colorBlindPalette, map]);

  // Final path reveal animation when this specific run finishes exploration
  useEffect(() => {
    if (!run || !run.found || playbackIndex < run.edgeIds.length) return;
    if (pathRevealProgress >= 1.0 || isRevealingRef.current || revealedRunRef.current === run) {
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
