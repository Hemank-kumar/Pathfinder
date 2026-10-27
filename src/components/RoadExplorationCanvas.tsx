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

interface RoadExplorationCanvasProps {
  customRun?: GraphRun | null;
  label?: string;
  isSecondary?: boolean;
}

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

  // Internal projection and render tracking
  const projectedRef = useRef<ProjectedGeometry | null>(null);
  const lastDrawnIndexRef = useRef<number>(0);
  const revealAnimRef = useRef<number | null>(null);
  const revealTimerRef = useRef<NodeJS.Timeout | null>(null);
  const isRevealingRef = useRef<boolean>(false);

  // Helper to re-project geometry to screen coordinates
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

  // Resize canvas to match map container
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

  // Full canvas redraw up to a specific event index
  const fullRedraw = useCallback(
    (upToIndex: number, pathProgress: number = 0) => {
      const canvas = canvasRef.current;
      if (!canvas || !roadGraph) return;

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const dpr = window.devicePixelRatio || 1;
      const colors = getCanvasThemeColors();

      ctx.clearRect(0, 0, canvas.width, canvas.height);

      if (!projectedRef.current) {
        recomputeProjection();
      }
      const projected = projectedRef.current;
      if (!projected) return;

      // 1. Draw base faint road network
      drawBaseRoadNetwork(ctx, roadGraph, projected, colors.road, dpr);

      // 2. Draw explored edges up to upToIndex
      if (run && upToIndex > 0) {
        const count = Math.min(upToIndex, run.edgeIds.length);
        drawBatchedEdges(ctx, run.edgeIds, 0, count, projected, colors.visited, 1.8, dpr);

        // Frontier highlight on most recent chunk (last ~25 edges)
        const frontierStart = Math.max(0, count - 25);
        if (count > frontierStart) {
          drawBatchedEdges(ctx, run.edgeIds, frontierStart, count, projected, colors.frontier, 2.5, dpr);
        }
      }

      // 3. Draw final path if revealed
      const effectivePathProgress =
        pathProgress > 0
          ? pathProgress
          : isCompleted || upToIndex >= (run?.edgeIds.length ?? 0)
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

      // 4. Draw Start and End node markers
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

      lastDrawnIndexRef.current = upToIndex;
    },
    [roadGraph, run, map, startNodeId, endNodeId, startCoord, endCoord, recomputeProjection, showFinalPath, isCompleted]
  );

  // Hook Leaflet events (zoomstart, zoomend, moveend, resize)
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
      fullRedraw(playbackIndex, pathRevealProgress);
    };

    const onMoveEnd = () => {
      updateCanvasDimensions();
      fullRedraw(playbackIndex, pathRevealProgress);
    };

    map.on('zoomstart', onZoomStart);
    map.on('zoomend', onZoomEnd);
    map.on('moveend', onMoveEnd);
    map.on('resize', updateCanvasDimensions);

    updateCanvasDimensions();
    fullRedraw(playbackIndex, pathRevealProgress);

    return () => {
      map.off('zoomstart', onZoomStart);
      map.off('zoomend', onZoomEnd);
      map.off('moveend', onMoveEnd);
      map.off('resize', updateCanvasDimensions);
    };
  }, [map, updateCanvasDimensions, fullRedraw, playbackIndex, pathRevealProgress]);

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

  // Redraw when theme or colors change
  useEffect(() => {
    fullRedraw(playbackIndex, pathRevealProgress);
  }, [darkMode, colorBlindPalette, fullRedraw, playbackIndex, pathRevealProgress]);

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
      // User scrubbed backward or reset -> full redraw
      fullRedraw(playbackIndex, pathRevealProgress);
      return;
    }

    if (playbackIndex > lastDrawnIndexRef.current) {
      const projected = projectedRef.current;
      if (!projected) {
        fullRedraw(playbackIndex, pathRevealProgress);
        return;
      }

      const prev = lastDrawnIndexRef.current;
      const curr = Math.min(playbackIndex, run.edgeIds.length);

      // Draw newly explored edges in visited color
      drawBatchedEdges(ctx, run.edgeIds, prev, curr, projected, colors.visited, 1.8, dpr);

      // Highlight newest edges in frontier color
      const frontierStart = Math.max(0, curr - 25);
      if (curr > frontierStart) {
        drawBatchedEdges(ctx, run.edgeIds, frontierStart, curr, projected, colors.frontier, 2.5, dpr);
      }

      lastDrawnIndexRef.current = curr;
    }
  }, [playbackIndex, run, fullRedraw, pathRevealProgress]);

  // Final path reveal animation when this specific run finishes exploration
  useEffect(() => {
    if (!run || !run.found || playbackIndex < run.edgeIds.length) return;
    if (pathRevealProgress >= 1.0 || isRevealingRef.current) return;

    isRevealingRef.current = true;
    if (revealTimerRef.current) clearTimeout(revealTimerRef.current);
    if (revealAnimRef.current) cancelAnimationFrame(revealAnimRef.current);

    // 200 ms pause after exploration ends before revealing path
    revealTimerRef.current = setTimeout(() => {
      let startTs: number | null = null;
      const duration = 1200; // 1.2s progressive reveal animation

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
        <div className="absolute top-3 left-3 bg-surface/95 border border-line px-3 py-2 rounded-lg text-xs font-medium text-fg shadow-md backdrop-blur-md pointer-events-auto space-y-1.5 min-w-[200px]">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-fg tracking-tight">{label}</span>
            {run && (
              <span
                className={`text-[10px] px-2 py-0.5 rounded-full font-medium ${
                  isCompleted
                    ? run.found
                      ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30'
                      : 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-500/30'
                    : status === 'running'
                    ? 'bg-primary/15 text-primary border border-primary/30 animate-pulse'
                    : 'bg-surface-3 text-fg-subtle border border-line'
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
            <div className="flex items-center justify-between text-[11px] font-mono text-fg-muted pt-1 border-t border-line/60">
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
