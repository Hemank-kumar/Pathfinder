'use client';

import React, { useEffect, useRef, useCallback } from 'react';
import { useMap } from 'react-leaflet';
import L from 'leaflet';
import { useSimStore } from '@/store/useSimStore';
import { getCanvasThemeColors, CanvasThemeColors } from '@/lib/utils/theme';
import {
  ProjectedGeometry,
  projectGraphEdges,
  drawBaseRoadNetwork,
  drawBatchedEdges,
  drawDashedRouteEdges,
  drawPartialProjectedEdge,
  drawJunctionPulse,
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

interface JunctionPulse {
  nodeId: number;
  startedAt: number;
  isReverse?: boolean;
}

const FRONTIER_WINDOW = 50;
const FRONTIER_REVEAL_MS = 160;
const PULSE_DURATION_MS = 600;
const MAX_ACTIVE_PULSES = 160;

// Alternative route palette matching Section 7 & Legend
const ALT_ROUTE_COLORS = [
  '#3b82f6', // Alternative 1: Blue
  '#f97316', // Alternative 2: Orange
  '#a855f7', // Alternative 3: Purple
  '#14b8a6', // Alternative 4: Teal
  '#ec4899', // Alternative 5: Pink
  '#84cc16', // Alternative 6: Lime
  '#0ea5e9', // Alternative 7: Sky
  '#eab308', // Alternative 8: Gold
  '#64748b', // Alternative 9: Slate
];

function sizeLayerCanvas(
  canvas: HTMLCanvasElement | null,
  widthPx: number,
  heightPx: number,
  dpr: number
): void {
  if (!canvas) return;
  canvas.width = Math.round(widthPx * dpr);
  canvas.height = Math.round(heightPx * dpr);
  canvas.style.width = `${widthPx}px`;
  canvas.style.height = `${heightPx}px`;
}

export function RoadExplorationCanvas({
  customRun,
  label,
  isSecondary = false,
}: RoadExplorationCanvasProps) {
  const map = useMap();

  // 5 independent stacked canvas layers (zero full-base or full-history redraws per animation tick)
  const baseCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const settledCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const frontierCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const routeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const markerCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // Store bindings
  const roadGraph = useSimStore((s) => s.roadGraph);
  const mainRun = useSimStore((s) => s.graphRun);
  const compareRun = useSimStore((s) => s.compareRun);
  const run = customRun !== undefined ? customRun : isSecondary ? compareRun : mainRun;

  const status = useSimStore((s) => s.status);
  const isPlaying = useSimStore((s) => s.isPlaying);
  const travelProfile = useSimStore((s) => s.travelProfile);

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
  const startSnapInfo = useSimStore((s) => s.startSnapInfo);
  const endSnapInfo = useSimStore((s) => s.endSnapInfo);

  const darkMode = useSimStore((s) => s.darkMode);
  const colorBlindPalette = useSimStore((s) => s.colorBlindPalette);
  const showFinalPath = useSimStore((s) => s.showFinalPath);
  const showExploredRoads = useSimStore((s) => s.showExploredRoads);
  const showAlternativeRoutes = useSimStore((s) => s.showAlternativeRoutes);
  const selectedAlternativeIndex = useSimStore((s) => s.selectedAlternativeIndex);
  const isolateSelectedAlternative = useSimStore((s) => s.isolateSelectedAlternative);
  const exploredOpacity = useSimStore((s) => s.exploredOpacity);
  const explorationDirection = useSimStore((s) => s.explorationDirection);

  // Internal projection and incremental cache refs
  const projectedRef = useRef<ProjectedGeometry | null>(null);
  const settledPaintedUpToRef = useRef<number>(0);
  const edgeDirMaskRef = useRef<Uint8Array | null>(null);
  const lastSettledContextKeyRef = useRef<string>('');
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

  // Reset incremental caches & animation state when run changes
  useEffect(() => {
    if (revealedRunRef.current !== run) {
      revealedRunRef.current = null;
      isRevealingRef.current = false;
      lastProcessedIndexRef.current = 0;
      settledPaintedUpToRef.current = 0;
      lastSettledContextKeyRef.current = '';
      if (roadGraph && roadGraph.edgeCount > 0) {
        edgeDirMaskRef.current = new Uint8Array(roadGraph.edgeCount);
      } else {
        edgeDirMaskRef.current = null;
      }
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
  }, [run, roadGraph]);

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

  // LAYER 1: Draw static road network ONLY when viewport, graph, theme, or travelProfile changes
  const renderBaseLayer = useCallback(() => {
    const canvas = baseCanvasRef.current;
    if (!canvas || !map) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!roadGraph || roadGraph.edgeCount === 0) return;

    if (!projectedRef.current) recomputeProjection();
    const projected = projectedRef.current;
    if (!projected) return;

    const dpr = window.devicePixelRatio || 1;
    const colors = getCanvasThemeColors();
    const viewport = { width: canvas.width, height: canvas.height };
    const zoom = map.getZoom();

    drawBaseRoadNetwork(
      ctx,
      roadGraph,
      projected,
      colors.road,
      dpr,
      viewport,
      zoom,
      travelProfile,
      colors.inaccessible
    );
  }, [map, roadGraph, travelProfile, recomputeProjection]);

  // Paint delta [startIdx, endIdx) onto Layer 2 (Settled Edges) + mark forward/reverse overlap
  const paintSettledDelta = useCallback(
    (
      ctx: CanvasRenderingContext2D,
      activeRun: GraphRun,
      startIdx: number,
      endIdx: number,
      projected: ProjectedGeometry,
      colors: CanvasThemeColors,
      dpr: number,
      viewport: { width: number; height: number }
    ) => {
      if (endIdx <= startIdx || !roadGraph) return;
      if (!edgeDirMaskRef.current || edgeDirMaskRef.current.length !== roadGraph.edgeCount) {
        edgeDirMaskRef.current = new Uint8Array(roadGraph.edgeCount);
      }
      const mask = edgeDirMaskRef.current;
      const dirs = activeRun.directions;
      const defaultRev = activeRun.explorationDirection === 'reverse';

      const fwdEdges: number[] = [];
      const revEdges: number[] = [];
      const sharedEdges: number[] = [];

      for (let i = startIdx; i < endIdx; i++) {
        const eid = activeRun.edgeIds[i];
        if (eid < 0 || eid >= mask.length) continue;
        const isRev = dirs ? dirs[i] === 1 : defaultRev;
        const bit = isRev ? 2 : 1;
        mask[eid] |= bit;

        if ((mask[eid] & 3) === 3 && (mask[eid] & 4) === 0) {
          mask[eid] |= 4;
          sharedEdges.push(eid);
        } else if (isRev) {
          revEdges.push(eid);
        } else {
          fwdEdges.push(eid);
        }
      }

      if (fwdEdges.length > 0) {
        drawBatchedEdges(ctx, fwdEdges, 0, fwdEdges.length, projected, colors.visited, 1.9, dpr, viewport);
      }
      if (revEdges.length > 0) {
        drawBatchedEdges(
          ctx,
          revEdges,
          0,
          revEdges.length,
          projected,
          colors.reverseVisited,
          1.9,
          dpr,
          viewport
        );
      }
      if (sharedEdges.length > 0) {
        drawBatchedEdges(ctx, sharedEdges, 0, sharedEdges.length, projected, colors.shared, 2.5, dpr, viewport);
      }
    },
    [roadGraph]
  );

  // LAYER 2: Incremental forward draw or checkpoint-assisted backward seek
  const renderSettledLayer = useCallback(
    (upToIndex: number) => {
      const canvas = settledCanvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      if (!roadGraph || !run || upToIndex <= 0) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        settledPaintedUpToRef.current = 0;
        if (edgeDirMaskRef.current) edgeDirMaskRef.current.fill(0);
        return;
      }

      if (!projectedRef.current) recomputeProjection();
      const projected = projectedRef.current;
      if (!projected) return;

      const dpr = window.devicePixelRatio || 1;
      const colors = getCanvasThemeColors();
      const viewport = { width: canvas.width, height: canvas.height };
      const zoom = map.getZoom();

      const count = Math.min(upToIndex, run.edgeIds.length);
      const isAtEnd = count >= run.edgeIds.length;
      const settledTarget = isAtEnd ? count : Math.max(0, count - FRONTIER_WINDOW);

      const cpKey = `${canvas.width}x${canvas.height}|${darkMode}|${colorBlindPalette}|${zoom}`;
      const cpMgr = checkpointMgrRef.current;
      cpMgr?.syncContextKey(cpKey);

      const contextChanged = lastSettledContextKeyRef.current !== cpKey;
      const movedBackward = settledTarget < settledPaintedUpToRef.current;

      if (contextChanged || movedBackward) {
        lastSettledContextKeyRef.current = cpKey;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        if (edgeDirMaskRef.current) edgeDirMaskRef.current.fill(0);

        const nearestCp = settledTarget > 0 ? cpMgr?.findNearestBefore(settledTarget) : null;
        if (nearestCp) {
          ctx.drawImage(nearestCp.canvas, 0, 0);
          // Rebuild overlap bitmask quickly up to checkpoint index without repainting geometry
          if (edgeDirMaskRef.current) {
            const dirs = run.directions;
            const defaultRev = run.explorationDirection === 'reverse';
            for (let i = 0; i < nearestCp.index; i++) {
              const eid = run.edgeIds[i];
              if (eid >= 0 && eid < edgeDirMaskRef.current.length) {
                edgeDirMaskRef.current[eid] |= dirs ? (dirs[i] === 1 ? 2 : 1) : defaultRev ? 2 : 1;
                if ((edgeDirMaskRef.current[eid] & 3) === 3) edgeDirMaskRef.current[eid] |= 4;
              }
            }
          }
          paintSettledDelta(ctx, run, nearestCp.index, settledTarget, projected, colors, dpr, viewport);
        } else {
          paintSettledDelta(ctx, run, 0, settledTarget, projected, colors, dpr, viewport);
        }
        settledPaintedUpToRef.current = settledTarget;
      } else if (settledTarget > settledPaintedUpToRef.current) {
        paintSettledDelta(
          ctx,
          run,
          settledPaintedUpToRef.current,
          settledTarget,
          projected,
          colors,
          dpr,
          viewport
        );
        settledPaintedUpToRef.current = settledTarget;
      }

      if (!isAtEnd && settledTarget > 0) {
        cpMgr?.maybeCapture(canvas, settledTarget);
      }
    },
    [roadGraph, run, map, darkMode, colorBlindPalette, recomputeProjection, paintSettledDelta]
  );

  // LAYER 3: Active Frontier, Compact-mode recent activity, Meeting bridge & Junction Pulses
  const renderFrontierLayer = useCallback(
    (upToIndex: number): boolean => {
      const canvas = frontierCanvasRef.current;
      if (!canvas) return false;
      const ctx = canvas.getContext('2d');
      if (!ctx) return false;

      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (!roadGraph || !run) return false;

      if (!projectedRef.current) recomputeProjection();
      const projected = projectedRef.current;
      if (!projected) return false;

      const dpr = window.devicePixelRatio || 1;
      const colors = getCanvasThemeColors();
      const viewport = { width: canvas.width, height: canvas.height };
      const now = performance.now();

      const count = Math.min(upToIndex, run.edgeIds.length);
      const isAtEnd = count >= run.edgeIds.length;
      const frontierStart = isAtEnd ? count : Math.max(0, count - FRONTIER_WINDOW);
      const isCompact = run.recordingLevel === 'compact';

      let hasActivePartials = false;
      if (!isAtEnd && count > frontierStart) {
        for (let idx = frontierStart; idx < count; idx++) {
          const eid = run.edgeIds[idx];
          const baseFrac = run.edgeFractions ? run.edgeFractions[idx] : 1.0;
          let animFrac = 1.0;

          if (isPlayingRef.current) {
            const startedAt = eventStartTimesRef.current.get(idx);
            if (startedAt !== undefined) {
              animFrac = Math.min(1.0, Math.max(0.1, (now - startedAt) / FRONTIER_REVEAL_MS));
              if (animFrac < 0.999) hasActivePartials = true;
            }
          } else {
            const windowSpan = Math.max(1, count - frontierStart);
            const relPos = (idx - frontierStart + 1) / windowSpan;
            animFrac = Math.max(0.25, 1.0 - (relPos - 0.1) * 0.45);
          }

          const effectiveFrac = Math.min(1.0, Math.max(0.1, baseFrac * animFrac));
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
            isReverseDir ? colors.reverseFrontier : colors.frontier,
            isCompact ? 2.1 : 2.8,
            dpr,
            viewport,
            reverseGeom
          );
        }
      }

      // Highlight final connecting edge where bidirectional frontiers met
      if (
        run.meetingEdge !== undefined &&
        run.meetingEdge >= 0 &&
        count > 0 &&
        (isAtEnd || (run.meetingEvents && run.meetingEvents.some((m) => m.eventIndex <= count)))
      ) {
        drawBatchedEdges(
          ctx,
          [run.meetingEdge],
          0,
          1,
          projected,
          colors.shared,
          3.6,
          dpr,
          viewport
        );
      }

      // Expanding junction pulses (3->10px radius over 600ms)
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
              pulse.isReverse ? colors.reverseFrontier : colors.frontier,
              dpr
            );
            surviving.push(pulse);
            hasActivePulses = true;
          }
        }
        activePulsesRef.current = surviving;
      }

      return hasActivePartials || hasActivePulses;
    },
    [roadGraph, run, map, recomputeProjection]
  );

  // LAYER 4: Candidate dashed amber routes, Final green route, and Alternative routes
  const renderRouteLayer = useCallback(
    (upToIndex: number, pathProgress: number) => {
      const canvas = routeCanvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (!roadGraph || !run) return;

      if (!projectedRef.current) recomputeProjection();
      const projected = projectedRef.current;
      if (!projected) return;

      const dpr = window.devicePixelRatio || 1;
      const colors = getCanvasThemeColors();
      const count = Math.min(upToIndex, run.edgeIds.length);
      const isAtEnd = count >= run.edgeIds.length;

      // Active best candidate dashed amber route before optimal route reveal finishes
      const effectivePathProgress =
        pathProgress > 0 ? pathProgress : isCompletedRef.current || isAtEnd ? 1.0 : 0;

      if (
        run.candidateRoutes &&
        run.candidateRoutes.length > 0 &&
        effectivePathProgress < 1.0 &&
        count > 0
      ) {
        let bestCand = null;
        for (let i = run.candidateRoutes.length - 1; i >= 0; i--) {
          if (run.candidateRoutes[i].eventIndex <= count) {
            bestCand = run.candidateRoutes[i];
            break;
          }
        }
        if (bestCand && bestCand.pathEdges.length > 0) {
          drawDashedRouteEdges(ctx, bestCand.pathEdges, projected, colors.candidate, 3.2, dpr, [8, 6]);
        }
      }

      // Alternative routes (drawn below optimal primary route when toggled)
      if (
        showAlternativeRoutes &&
        run.alternativePaths &&
        run.alternativePaths.length > 1 &&
        isAtEnd
      ) {
        for (let altIdx = run.alternativePaths.length - 1; altIdx >= 1; altIdx--) {
          if (isolateSelectedAlternative && selectedAlternativeIndex !== altIdx) {
            continue;
          }
          const alt = run.alternativePaths[altIdx];
          if (!alt.pathEdges || alt.pathEdges.length === 0) continue;
          const color = ALT_ROUTE_COLORS[(altIdx - 1) % ALT_ROUTE_COLORS.length];
          const isSelected = selectedAlternativeIndex === altIdx;
          drawBatchedEdges(
            ctx,
            alt.pathEdges,
            0,
            alt.pathEdges.length,
            projected,
            color,
            isSelected ? 4.8 : 2.8,
            dpr
          );
        }
      }

      // Final optimal route (Green), unless isolating an alternative route > 0
      const hidePrimaryForIsolation =
        isolateSelectedAlternative &&
        selectedAlternativeIndex > 0 &&
        run.alternativePaths &&
        run.alternativePaths.length > selectedAlternativeIndex;

      if (
        !hidePrimaryForIsolation &&
        run.found &&
        run.pathEdges.length > 0 &&
        effectivePathProgress > 0
      ) {
        drawRoadFinalPath(ctx, run.pathEdges, projected, {
          progress: effectivePathProgress,
          colors,
          dpr,
          showPath: showFinalPath,
        });
      }
    },
    [
      roadGraph,
      run,
      recomputeProjection,
      showAlternativeRoutes,
      isolateSelectedAlternative,
      selectedAlternativeIndex,
      showFinalPath,
    ]
  );

  // LAYER 5: Start/End markers, snapping connector dashed lines, pulsing white meeting markers
  const renderMarkerLayer = useCallback(
    (upToIndex: number) => {
      const canvas = markerCanvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (!roadGraph) return;

      const dpr = window.devicePixelRatio || 1;
      const colors = getCanvasThemeColors();

      // Snapping connector line for Start click -> snapped road intersection
      if (startCoord && startNodeId !== null && startNodeId < roadGraph.nodeCount) {
        const rawPt = map.latLngToContainerPoint(L.latLng(startCoord.lat, startCoord.lng));
        const snapPt = map.latLngToContainerPoint(
          L.latLng(roadGraph.nodeLats[startNodeId], roadGraph.nodeLngs[startNodeId])
        );
        const distMeters = startSnapInfo?.distanceMeters ?? 0;
        if (distMeters > 4) {
          ctx.save();
          ctx.strokeStyle = colors.start;
          ctx.lineWidth = 1.5 * dpr;
          ctx.setLineDash([4 * dpr, 4 * dpr]);
          ctx.beginPath();
          ctx.moveTo(rawPt.x * dpr, rawPt.y * dpr);
          ctx.lineTo(snapPt.x * dpr, snapPt.y * dpr);
          ctx.stroke();
          ctx.restore();
        }
        drawNodeMarker(ctx, snapPt.x, snapPt.y, colors.start, colors.surface, 7, dpr);
      } else if (startNodeId !== null && startNodeId < roadGraph.nodeCount) {
        const pt = map.latLngToContainerPoint(
          L.latLng(roadGraph.nodeLats[startNodeId], roadGraph.nodeLngs[startNodeId])
        );
        drawNodeMarker(ctx, pt.x, pt.y, colors.start, colors.surface, 7, dpr);
      } else if (startCoord) {
        const pt = map.latLngToContainerPoint(L.latLng(startCoord.lat, startCoord.lng));
        drawNodeMarker(ctx, pt.x, pt.y, colors.start, colors.surface, 7, dpr);
      }

      // Snapping connector line for End click -> snapped road intersection
      if (endCoord && endNodeId !== null && endNodeId < roadGraph.nodeCount) {
        const rawPt = map.latLngToContainerPoint(L.latLng(endCoord.lat, endCoord.lng));
        const snapPt = map.latLngToContainerPoint(
          L.latLng(roadGraph.nodeLats[endNodeId], roadGraph.nodeLngs[endNodeId])
        );
        const distMeters = endSnapInfo?.distanceMeters ?? 0;
        if (distMeters > 4) {
          ctx.save();
          ctx.strokeStyle = colors.end;
          ctx.lineWidth = 1.5 * dpr;
          ctx.setLineDash([4 * dpr, 4 * dpr]);
          ctx.beginPath();
          ctx.moveTo(rawPt.x * dpr, rawPt.y * dpr);
          ctx.lineTo(snapPt.x * dpr, snapPt.y * dpr);
          ctx.stroke();
          ctx.restore();
        }
        if ((run?.explorationDirection ?? explorationDirection) === 'reverse') {
          drawJunctionPulse(ctx, snapPt.x, snapPt.y, 11, 0.9, colors.reverseFrontier, dpr);
        }
        drawNodeMarker(ctx, snapPt.x, snapPt.y, colors.end, colors.surface, 7, dpr);
      } else if (endNodeId !== null && endNodeId < roadGraph.nodeCount) {
        const pt = map.latLngToContainerPoint(
          L.latLng(roadGraph.nodeLats[endNodeId], roadGraph.nodeLngs[endNodeId])
        );
        if ((run?.explorationDirection ?? explorationDirection) === 'reverse') {
          drawJunctionPulse(ctx, pt.x, pt.y, 11, 0.9, colors.reverseFrontier, dpr);
        }
        drawNodeMarker(ctx, pt.x, pt.y, colors.end, colors.surface, 7, dpr);
      } else if (endCoord) {
        const pt = map.latLngToContainerPoint(L.latLng(endCoord.lat, endCoord.lng));
        if ((run?.explorationDirection ?? explorationDirection) === 'reverse') {
          drawJunctionPulse(ctx, pt.x, pt.y, 11, 0.9, colors.reverseFrontier, dpr);
        }
        drawNodeMarker(ctx, pt.x, pt.y, colors.end, colors.surface, 7, dpr);
      }

      // Meeting point white pulse marker when frontiers intersect or converge
      if (run) {
        const count = Math.min(upToIndex, run.edgeIds.length);
        const isAtEnd = count >= run.edgeIds.length;
        const activeMeeting =
          run.meetingEvents && run.meetingEvents.length > 0
            ? [...run.meetingEvents].reverse().find((m) => m.eventIndex <= count)
            : undefined;
        const mNode =
          activeMeeting?.nodeId ??
          (isAtEnd && run.meetingNode !== undefined && run.meetingNode >= 0
            ? run.meetingNode
            : -1);

        if (mNode >= 0 && mNode < roadGraph.nodeCount) {
          const mPt = map.latLngToContainerPoint(
            L.latLng(roadGraph.nodeLats[mNode], roadGraph.nodeLngs[mNode])
          );
          drawJunctionPulse(ctx, mPt.x, mPt.y, 12, 0.95, colors.shared, dpr);
          drawJunctionPulse(ctx, mPt.x, mPt.y, 7, 0.95, colors.candidate, dpr);
        }
      }
    },
    [
      roadGraph,
      map,
      startCoord,
      endCoord,
      startNodeId,
      endNodeId,
      startSnapInfo,
      endSnapInfo,
      run,
      explorationDirection,
    ]
  );

  const renderAllLayers = useCallback(
    (upToIndex: number, pathProgress: number = 0, includeBase: boolean = true): boolean => {
      if (includeBase) {
        renderBaseLayer();
      }
      renderSettledLayer(upToIndex);
      const needsMoreFx = renderFrontierLayer(upToIndex);
      renderRouteLayer(upToIndex, pathProgress);
      renderMarkerLayer(upToIndex);
      return needsMoreFx;
    },
    [renderBaseLayer, renderSettledLayer, renderFrontierLayer, renderRouteLayer, renderMarkerLayer]
  );

  const updateCanvasDimensions = useCallback(() => {
    if (!map) return;
    const size = map.getSize();
    const dpr = window.devicePixelRatio || 1;
    sizeLayerCanvas(baseCanvasRef.current, size.x, size.y, dpr);
    sizeLayerCanvas(settledCanvasRef.current, size.x, size.y, dpr);
    sizeLayerCanvas(frontierCanvasRef.current, size.x, size.y, dpr);
    sizeLayerCanvas(routeCanvasRef.current, size.x, size.y, dpr);
    sizeLayerCanvas(markerCanvasRef.current, size.x, size.y, dpr);
    lastSettledContextKeyRef.current = '';
    recomputeProjection();
  }, [map, recomputeProjection]);

  // Hook Leaflet viewport events once per map/graph lifecycle (NOT per playback tick)
  useEffect(() => {
    if (!map) return;

    const setLayerVisibility = (visible: boolean) => {
      const val = visible ? '1' : '0';
      if (baseCanvasRef.current) baseCanvasRef.current.style.opacity = val;
      if (frontierCanvasRef.current) frontierCanvasRef.current.style.opacity = val;
      if (routeCanvasRef.current) routeCanvasRef.current.style.opacity = val;
      if (markerCanvasRef.current) markerCanvasRef.current.style.opacity = val;
      if (settledCanvasRef.current && !visible) {
        settledCanvasRef.current.style.opacity = '0';
      } else if (settledCanvasRef.current && visible) {
        const s = useSimStore.getState();
        settledCanvasRef.current.style.opacity = s.showExploredRoads
          ? String(s.exploredOpacity)
          : '0';
      }
    };

    const onZoomStart = () => setLayerVisibility(false);
    const onZoomEnd = () => {
      setLayerVisibility(true);
      updateCanvasDimensions();
      renderAllLayers(playbackIndexRef.current, pathRevealProgressRef.current, true);
    };
    const onMoveEnd = () => {
      updateCanvasDimensions();
      renderAllLayers(playbackIndexRef.current, pathRevealProgressRef.current, true);
    };
    const onResize = () => {
      updateCanvasDimensions();
      renderAllLayers(playbackIndexRef.current, pathRevealProgressRef.current, true);
    };

    map.on('zoomstart', onZoomStart);
    map.on('zoomend', onZoomEnd);
    map.on('moveend', onMoveEnd);
    map.on('resize', onResize);

    updateCanvasDimensions();
    renderAllLayers(playbackIndexRef.current, pathRevealProgressRef.current, true);

    return () => {
      map.off('zoomstart', onZoomStart);
      map.off('zoomend', onZoomEnd);
      map.off('moveend', onMoveEnd);
      map.off('resize', onResize);
    };
  }, [map, updateCanvasDimensions, renderAllLayers]);

  // Handle Map Interaction Lock during active playback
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

  // Re-render static & route layers cleanly when theme/profile/display settings change (never clearing settled unnecessarily)
  useEffect(() => {
    renderBaseLayer();
    renderMarkerLayer(playbackIndexRef.current);
  }, [darkMode, colorBlindPalette, travelProfile, renderBaseLayer, renderMarkerLayer]);

  useEffect(() => {
    renderRouteLayer(playbackIndexRef.current, pathRevealProgressRef.current);
  }, [
    darkMode,
    colorBlindPalette,
    showFinalPath,
    showAlternativeRoutes,
    selectedAlternativeIndex,
    isolateSelectedAlternative,
    renderRouteLayer,
  ]);

  // Exploration & junction pulse incremental update loop (skips expensive base-map redraw)
  useEffect(() => {
    if (!run || !roadGraph) {
      renderSettledLayer(0);
      renderFrontierLayer(0);
      renderRouteLayer(0, 0);
      renderMarkerLayer(0);
      return;
    }

    const curr = Math.min(playbackIndex, run.edgeIds.length);
    const prev = lastProcessedIndexRef.current;

    if (curr === 0) {
      eventStartTimesRef.current.clear();
      seenPulseNodesRef.current.clear();
      activePulsesRef.current = [];
    } else if (curr < prev) {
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
      const pruneBefore = Math.max(0, curr - FRONTIER_WINDOW - 64);
      for (const k of eventStartTimesRef.current.keys()) {
        if (k < pruneBefore) eventStartTimesRef.current.delete(k);
      }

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
          activePulsesRef.current.push({
            nodeId: fromNode,
            startedAt: now,
            isReverse: isReversePulse,
          });
          if (activePulsesRef.current.length > MAX_ACTIVE_PULSES) {
            activePulsesRef.current.shift();
          }
        }
      }
    }

    lastProcessedIndexRef.current = curr;

    renderSettledLayer(curr);
    const needsMoreFx = renderFrontierLayer(curr);
    renderRouteLayer(curr, pathRevealProgressRef.current);
    renderMarkerLayer(curr);

    if (needsMoreFx && !fxRafRef.current) {
      const stepFx = () => {
        fxRafRef.current = null;
        const stillNeeds = renderFrontierLayer(playbackIndexRef.current);
        if (stillNeeds) {
          fxRafRef.current = requestAnimationFrame(stepFx);
        }
      };
      fxRafRef.current = requestAnimationFrame(stepFx);
    }
  }, [
    playbackIndex,
    run,
    roadGraph,
    isPlaying,
    renderSettledLayer,
    renderFrontierLayer,
    renderRouteLayer,
    renderMarkerLayer,
  ]);

  // Cleanup FX animation frame on unmount
  useEffect(() => {
    return () => {
      if (fxRafRef.current) {
        cancelAnimationFrame(fxRafRef.current);
        fxRafRef.current = null;
      }
    };
  }, []);

  // Final path reveal animation when exploration finishes
  useEffect(() => {
    if (!run || !run.found || playbackIndex < run.edgeIds.length) return;
    if (pathRevealProgress >= 1.0 || isRevealingRef.current || revealedRunRef.current === run) {
      return;
    }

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
      const duration = 1100;

      const stepAnim = (ts: number) => {
        if (!startTs) startTs = ts;
        const elapsed = ts - startTs;
        const p = Math.min(1.0, elapsed / duration);

        renderRouteLayer(run.edgeIds.length, p);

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
    }, 150);

    return () => {
      if (revealTimerRef.current) clearTimeout(revealTimerRef.current);
      if (revealAnimRef.current) cancelAnimationFrame(revealAnimRef.current);
      isRevealingRef.current = false;
    };
  }, [playbackIndex, run, isSecondary, renderRouteLayer, setPathRevealProgress, pathRevealProgress]);

  return (
    <div
      className="absolute inset-0 pointer-events-none z-[450]"
      style={{ overflow: 'hidden' }}
    >
      {/* Layer 1: Static Accessible & Inaccessible Road Network */}
      <canvas
        ref={baseCanvasRef}
        data-layer="base"
        className="absolute inset-0 block transition-opacity duration-150"
        style={{ pointerEvents: 'none' }}
      />
      {/* Layer 2: Incremental Settled Exploration Roads (CSS opacity controlled by user slider) */}
      <canvas
        ref={settledCanvasRef}
        data-layer="settled"
        className="absolute inset-0 block transition-opacity duration-150"
        style={{
          pointerEvents: 'none',
          opacity: showExploredRoads ? exploredOpacity : 0,
        }}
      />
      {/* Layer 3: Active Frontier, Meeting Bridge Highlight, and Junction Pulses */}
      <canvas
        ref={frontierCanvasRef}
        data-layer="frontier"
        className="absolute inset-0 block transition-opacity duration-150"
        style={{ pointerEvents: 'none' }}
      />
      {/* Layer 4: Candidate Amber Dashed Routes, Optimal Green Route, & Alternative Routes */}
      <canvas
        ref={routeCanvasRef}
        data-layer="route"
        className="absolute inset-0 block transition-opacity duration-150"
        style={{ pointerEvents: 'none' }}
      />
      {/* Layer 5: Start/End Markers, Snap Connectors & Meeting Node Pulse */}
      <canvas
        ref={markerCanvasRef}
        data-layer="markers"
        className="absolute inset-0 block transition-opacity duration-150"
        style={{ pointerEvents: 'none' }}
      />
      {label && (
        <div className="absolute top-3 left-3 bg-surface border border-line px-3 py-2 rounded-md text-xs font-medium text-fg shadow-sm pointer-events-auto space-y-1.5 min-w-[210px]">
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
                    ? 'Route ready'
                    : 'No route'
                  : status === 'running'
                  ? 'Exploring...'
                  : 'Ready'}
              </span>
            )}
          </div>
          {run && (
            <div className="flex items-center justify-between text-[11px] font-mono text-fg-muted pt-1 border-t border-line gap-2">
              <span>
                Events: <strong className="text-fg">{Math.min(playbackIndex, run.edgeIds.length).toLocaleString()}</strong> / {run.edgeIds.length.toLocaleString()}
              </span>
              <span>
                {(elapsedTime / 1000).toFixed(2)}s
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
