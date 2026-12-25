'use client';

import React, { useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { useMap } from 'react-leaflet';
import L from 'leaflet';
import { useSimStore, SimulationResult } from '@/store/useSimStore';
import { getCanvasThemeColors } from '@/lib/utils/theme';
import { drawMatrixFinalPath } from '@/lib/viz/drawFinalPath';
import { drawNodeMarker } from '@/lib/viz/explorationRenderer';

export function RoadCanvasOverlay() {
  const map = useMap();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const offscreenRef = useRef<HTMLCanvasElement | null>(null);
  const lastStepPaintedRef = useRef<number>(0);
  const lastSimResultRef = useRef<SimulationResult | null>(null);
  const lastThemeKeyRef = useRef<string>('');

  const revealTimerRef = useRef<NodeJS.Timeout | null>(null);
  const revealAnimRef = useRef<number | null>(null);
  const isRevealingRef = useRef<boolean>(false);
  const revealedForResultRef = useRef<SimulationResult | null>(null);

  const gridData = useSimStore((s) => s.gridData);
  const bounds = useSimStore((s) => s.bounds);
  const status = useSimStore((s) => s.status);
  const setStatus = useSimStore((s) => s.setStatus);
  const speed = useSimStore((s) => s.speed);
  const currentStep = useSimStore((s) => s.currentStep);
  const setCurrentStep = useSimStore((s) => s.setCurrentStep);
  const simulationResult = useSimStore((s) => s.simulationResult);
  const darkMode = useSimStore((s) => s.darkMode);
  const colorBlindPalette = useSimStore((s) => s.colorBlindPalette);
  const startPoint = useSimStore((s) => s.startPoint);
  const endPoint = useSimStore((s) => s.endPoint);
  const finalPath = useSimStore((s) => s.finalPath);
  const showFinalPath = useSimStore((s) => s.showFinalPath);
  const finalPathProgress = useSimStore((s) => s.finalPathProgress);
  const setElapsedTimeMs = useSimStore((s) => s.setElapsedTimeMs);

  // Maintain offscreen 1px-per-cell exploration buffer so per-frame painting is O(deltaSteps)
  const syncOffscreenBuffer = useCallback(
    (stepsToRender: number) => {
      if (!gridData) return null;
      const { width: gw, height: gh } = gridData;

      if (!offscreenRef.current) {
        offscreenRef.current = document.createElement('canvas');
      }
      const offscreen = offscreenRef.current;
      const colors = getCanvasThemeColors();
      const themeKey = `${colors.frontier}|${colors.visited}|${darkMode}|${colorBlindPalette}|${gw}x${gh}`;

      const needsReset =
        offscreen.width !== gw ||
        offscreen.height !== gh ||
        lastSimResultRef.current !== simulationResult ||
        lastThemeKeyRef.current !== themeKey ||
        stepsToRender < lastStepPaintedRef.current;

      const offCtx = offscreen.getContext('2d');
      if (!offCtx) return null;

      if (needsReset) {
        offscreen.width = gw;
        offscreen.height = gh;
        offCtx.clearRect(0, 0, gw, gh);
        lastStepPaintedRef.current = 0;
        lastSimResultRef.current = simulationResult;
        lastThemeKeyRef.current = themeKey;
      }

      if (simulationResult && stepsToRender > lastStepPaintedRef.current) {
        const startIdx = lastStepPaintedRef.current;
        const endIdx = Math.min(stepsToRender, simulationResult.steps.length);

        for (let i = startIdx; i < endIdx; i++) {
          const step = simulationResult.steps[i];
          if (step.type === 'path') continue;
          offCtx.fillStyle = step.type === 'frontier' ? colors.frontier : colors.visited;
          offCtx.fillRect(step.x, step.y, 1, 1);
        }
        lastStepPaintedRef.current = endIdx;
      }

      return offscreen;
    },
    [gridData, simulationResult, darkMode, colorBlindPalette]
  );

  // Main canvas render function
  const renderCanvas = useCallback(
    (explicitProgress?: number) => {
      const canvas = canvasRef.current;
      if (!canvas || !gridData) return;

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const cw = canvas.width;
      const ch = canvas.height;
      if (cw <= 0 || ch <= 0) return;

      const dpr = window.devicePixelRatio || 1;
      const colors = getCanvasThemeColors();
      const { width: gw, height: gh, matrix } = gridData;

      ctx.clearRect(0, 0, cw, ch);

      const cellW = cw / gw;
      const cellH = ch / gh;

      // 1. Draw base road network (walkable road cells)
      ctx.fillStyle = darkMode ? 'rgba(255, 255, 255, 0.22)' : 'rgba(30, 30, 30, 0.16)';
      for (let gy = 0; gy < gh; gy++) {
        for (let gx = 0; gx < gw; gx++) {
          if (matrix[gy * gw + gx] === 0) {
            ctx.fillRect(gx * cellW, gy * cellH, Math.ceil(cellW), Math.ceil(cellH));
          }
        }
      }

      // 2. Blit incrementally updated offscreen exploration buffer
      if (simulationResult && currentStep > 0) {
        const stepsToRender = Math.min(currentStep, simulationResult.steps.length);
        const offscreen = syncOffscreenBuffer(stepsToRender);
        if (offscreen) {
          ctx.save();
          ctx.imageSmoothingEnabled = false;
          ctx.drawImage(offscreen, 0, 0, cw, ch);
          ctx.restore();
        }

        // Active head traveler
        if (stepsToRender > 0 && status === 'running') {
          const activeStep = simulationResult.steps[stepsToRender - 1];
          if (activeStep.type !== 'path') {
            ctx.fillStyle = colors.head;
            ctx.fillRect(
              activeStep.x * cellW - cellW * 0.5,
              activeStep.y * cellH - cellH * 0.5,
              cellW * 2,
              cellH * 2
            );
          }
        }
      }

      // 3. Draw Persistent Final Path Layer ON TOP of explored cells
      const activeProgress =
        explicitProgress !== undefined
          ? explicitProgress
          : finalPathProgress || (status === 'completed' ? 1.0 : 0);

      const points =
        finalPath && finalPath.kind === 'grid'
          ? finalPath.points
          : simulationResult && simulationResult.path && simulationResult.path.length > 0
          ? simulationResult.path
          : null;

      if (showFinalPath && points && points.length > 0 && activeProgress > 0) {
        drawMatrixFinalPath(ctx, points, cellW, cellH, {
          progress: activeProgress,
          colors,
          dpr,
          showPath: true,
        });
      }

      // 4. Start & End Waypoint Markers ON TOP of everything
      if (startPoint) {
        drawNodeMarker(
          ctx,
          (startPoint.x + 0.5) * cellW,
          (startPoint.y + 0.5) * cellH,
          colors.start,
          colors.surface,
          6,
          dpr
        );
      }
      if (endPoint) {
        drawNodeMarker(
          ctx,
          (endPoint.x + 0.5) * cellW,
          (endPoint.y + 0.5) * cellH,
          colors.end,
          colors.surface,
          6,
          dpr
        );
      }
    },
    [
      gridData,
      simulationResult,
      currentStep,
      darkMode,
      status,
      finalPath,
      showFinalPath,
      finalPathProgress,
      startPoint,
      endPoint,
      syncOffscreenBuffer,
    ]
  );

  // Synchronize canvas size and position with Leaflet overlay pane
  const updateCanvasPosition = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || !bounds || !gridData) return;

    const northWest = map.latLngToLayerPoint(L.latLng(bounds.north, bounds.west));
    const southEast = map.latLngToLayerPoint(L.latLng(bounds.south, bounds.east));

    const width = Math.round(southEast.x - northWest.x);
    const height = Math.round(southEast.y - northWest.y);
    const dpr = window.devicePixelRatio || 1;

    L.DomUtil.setPosition(canvas, northWest);
    canvas.style.width = `${Math.max(1, width)}px`;
    canvas.style.height = `${Math.max(1, height)}px`;
    canvas.width = Math.round(Math.max(1, width) * dpr);
    canvas.height = Math.round(Math.max(1, height) * dpr);

    renderCanvas();
  }, [map, bounds, gridData, renderCanvas]);

  // Hook Leaflet events
  useEffect(() => {
    map.on('move', updateCanvasPosition);
    map.on('zoom', updateCanvasPosition);
    map.on('viewreset', updateCanvasPosition);
    map.on('resize', updateCanvasPosition);
    updateCanvasPosition();

    return () => {
      map.off('move', updateCanvasPosition);
      map.off('zoom', updateCanvasPosition);
      map.off('viewreset', updateCanvasPosition);
      map.off('resize', updateCanvasPosition);
    };
  }, [map, updateCanvasPosition]);

  // Redraw when state changes
  useEffect(() => {
    renderCanvas();
  }, [renderCanvas]);

  // Reset reveal tracking when simulationResult changes & cleanup offscreen buffer on unmount
  useEffect(() => {
    if (revealedForResultRef.current !== simulationResult) {
      revealedForResultRef.current = null;
      isRevealingRef.current = false;
    }
  }, [simulationResult]);

  useEffect(() => {
    return () => {
      if (offscreenRef.current) {
        offscreenRef.current.width = 0;
        offscreenRef.current.height = 0;
        offscreenRef.current = null;
      }
    };
  }, []);

  // Exploration playback loop
  useEffect(() => {
    if (status !== 'running' || !simulationResult) return;

    let animId: number;
    let lastTs = performance.now();

    const animate = () => {
      const now = performance.now();
      const deltaMs = Math.min(100, Math.max(1, now - lastTs));
      lastTs = now;

      const cur = useSimStore.getState().currentStep;
      const total = simulationResult.steps.length;

      if (cur >= total) {
        if (simulationResult.path.length === 0) {
          setStatus('completed');
        }
        return;
      }

      const increment = Math.max(1, Math.round(Math.pow(speed / 60, 1.25)));
      const nextStep = Math.min(total, cur + increment);
      setCurrentStep(nextStep);
      setElapsedTimeMs(useSimStore.getState().elapsedTimeMs + deltaMs);

      animId = requestAnimationFrame(animate);
    };

    animId = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(animId);
  }, [status, simulationResult, speed, setCurrentStep, setStatus, setElapsedTimeMs]);

  // Reveal animation: 200 ms pause after exploration finishes, then 1.2s progressive reveal
  useEffect(() => {
    const isDone =
      simulationResult &&
      simulationResult.path.length > 0 &&
      currentStep >= simulationResult.steps.length;

    if (!isDone) return;
    if (finalPathProgress >= 1.0 || isRevealingRef.current || revealedForResultRef.current === simulationResult) {
      return;
    }

    isRevealingRef.current = true;
    revealedForResultRef.current = simulationResult;
    if (revealTimerRef.current) clearTimeout(revealTimerRef.current);
    if (revealAnimRef.current) cancelAnimationFrame(revealAnimRef.current);

    revealTimerRef.current = setTimeout(() => {
      let startTs: number | null = null;
      const duration = 1200;

      const step = (ts: number) => {
        if (!startTs) startTs = ts;
        const elapsed = ts - startTs;
        const p = Math.min(1.0, elapsed / duration);

        renderCanvas(p);

        if (p < 1.0) {
          revealAnimRef.current = requestAnimationFrame(step);
        } else {
          revealAnimRef.current = null;
          isRevealingRef.current = false;
          useSimStore.getState().setFinalPathProgress(1.0);
          useSimStore.getState().setStatus('completed');
        }
      };

      revealAnimRef.current = requestAnimationFrame(step);
    }, 200);

    return () => {
      if (revealTimerRef.current) clearTimeout(revealTimerRef.current);
      if (revealAnimRef.current) cancelAnimationFrame(revealAnimRef.current);
      isRevealingRef.current = false;
    };
  }, [currentStep, simulationResult, renderCanvas, finalPathProgress]);

  if (!gridData || !bounds) return null;

  const overlayPane = map.getPanes().overlayPane;
  if (!overlayPane) return null;

  return createPortal(
    <canvas
      ref={canvasRef}
      className="pointer-events-none"
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        zIndex: 450,
      }}
    />,
    overlayPane
  );
}
