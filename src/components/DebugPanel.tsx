'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { useSimStore } from '@/store/useSimStore';
import { computeBBoxDimensionsMeters } from '@/lib/data/geo';

export function DebugPanel() {
  const [showDebug, setShowDebug] = useState(() => {
    if (typeof window !== 'undefined') {
      const urlParams = new URLSearchParams(window.location.search);
      return urlParams.get('debug') === '1' || urlParams.has('debug');
    }
    return false;
  });
  const [canvasInfo, setCanvasInfo] = useState<{
    inDom: boolean;
    cssSize: string;
    pixelSize: string;
    dpr: number;
    zIndex: string;
  }>({
    inDom: false,
    cssSize: 'N/A',
    pixelSize: 'N/A',
    dpr: 1,
    zIndex: 'N/A',
  });

  const bounds = useSimStore((s) => s.bounds);
  const gridData = useSimStore((s) => s.gridData);
  const startPoint = useSimStore((s) => s.startPoint);
  const endPoint = useSimStore((s) => s.endPoint);
  const simulationResult = useSimStore((s) => s.simulationResult);
  const status = useSimStore((s) => s.status);
  const errorMessage = useSimStore((s) => s.errorMessage);
  const viewMode = useSimStore((s) => s.viewMode);

  // Poll canvas DOM state every 500ms when debug panel is visible
  useEffect(() => {
    if (!showDebug) return;

    const checkCanvas = () => {
      const canvas = document.querySelector('canvas');
      if (!canvas) {
        setCanvasInfo({
          inDom: false,
          cssSize: '0 x 0',
          pixelSize: '0 x 0',
          dpr: window.devicePixelRatio || 1,
          zIndex: 'N/A',
        });
      } else {
        const style = window.getComputedStyle(canvas);
        setCanvasInfo({
          inDom: true,
          cssSize: `${canvas.clientWidth} x ${canvas.clientHeight} px`,
          pixelSize: `${canvas.width} x ${canvas.height} px`,
          dpr: window.devicePixelRatio || 1,
          zIndex: style.zIndex || 'auto',
        });
      }
    };

    checkCanvas();
    const interval = setInterval(checkCanvas, 600);
    return () => clearInterval(interval);
  }, [showDebug]);

  // Compute connected components analysis of gridData
  const componentAnalysis = useMemo(() => {
    if (!gridData) return null;
    const { width, height, matrix } = gridData;
    const size = width * height;
    const compMap = new Int32Array(size).fill(-1);

    let compCount = 0;
    const compSizes: number[] = [];

    for (let i = 0; i < size; i++) {
      if (matrix[i] !== 0 || compMap[i] !== -1) continue;

      const compId = compCount++;
      let currentSize = 0;
      const queue = [i];
      compMap[i] = compId;

      let head = 0;
      while (head < queue.length) {
        const curr = queue[head++];
        currentSize++;

        const cx = curr % width;
        const cy = Math.floor(curr / width);

        const neighbors = [
          [cx + 1, cy],
          [cx - 1, cy],
          [cx, cy + 1],
          [cx, cy - 1],
          [cx + 1, cy + 1],
          [cx - 1, cy + 1],
          [cx + 1, cy - 1],
          [cx - 1, cy - 1],
        ];

        for (const [nx, ny] of neighbors) {
          if (nx >= 0 && nx < width && ny >= 0 && ny < height) {
            const nIdx = ny * width + nx;
            if (matrix[nIdx] === 0 && compMap[nIdx] === -1) {
              compMap[nIdx] = compId;
              queue.push(nIdx);
            }
          }
        }
      }

      compSizes.push(currentSize);
    }

    const largestCompSize = compSizes.length > 0 ? Math.max(...compSizes) : 0;
    const largestCompIdx = compSizes.indexOf(largestCompSize);

    // Check start and end component membership
    let startCompId = -1;
    let endCompId = -1;

    if (startPoint && startPoint.x >= 0 && startPoint.x < width && startPoint.y >= 0 && startPoint.y < height) {
      startCompId = compMap[startPoint.y * width + startPoint.x];
    }

    if (endPoint && endPoint.x >= 0 && endPoint.x < width && endPoint.y >= 0 && endPoint.y < height) {
      endCompId = compMap[endPoint.y * width + endPoint.x];
    }

    const sameComponent = startCompId !== -1 && startCompId === endCompId;
    const isStartInLargest = startCompId !== -1 && startCompId === largestCompIdx;
    const isEndInLargest = endCompId !== -1 && endCompId === largestCompIdx;

    return {
      compCount,
      largestCompSize,
      startCompId,
      endCompId,
      sameComponent,
      isStartInLargest,
      isEndInLargest,
    };
  }, [gridData, startPoint, endPoint]);

  if (!showDebug) return null;

  const bboxDims = bounds ? computeBBoxDimensionsMeters(bounds) : null;
  const totalCells = gridData ? gridData.width * gridData.height : 0;
  const walkablePercent = totalCells > 0 && gridData ? ((gridData.roadCellCount / totalCells) * 100).toFixed(1) : '0';

  const isStartWalkable =
    gridData && startPoint ? gridData.matrix[startPoint.y * gridData.width + startPoint.x] === 0 : false;
  const isEndWalkable =
    gridData && endPoint ? gridData.matrix[endPoint.y * gridData.width + endPoint.x] === 0 : false;

  return (
    <div
      role="region"
      aria-label="Diagnostic Debug Panel"
      className="fixed top-14 right-4 z-50 bg-surface border border-line-strong rounded-md shadow-sm p-3 text-[11px] font-mono text-fg w-84 max-h-[85vh] overflow-y-auto space-y-2 select-text"
    >
      <div className="flex items-center justify-between border-b border-line pb-1.5 font-sans">
        <div className="flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full bg-warning animate-pulse" />
          <span className="font-semibold text-xs text-fg">Grid Diagnostic Panel (?debug=1)</span>
        </div>
        <button
          type="button"
          onClick={() => setShowDebug(false)}
          className="text-fg-subtle hover:text-fg text-xs px-1"
        >
          ✕
        </button>
      </div>

      {/* Mode & Status */}
      <div className="space-y-1">
        <div className="text-fg-muted font-sans font-semibold text-[10px] uppercase">Simulation State</div>
        <div className="grid grid-cols-2 gap-x-2">
          <span className="text-fg-subtle">Mode:</span>
          <span className="font-semibold text-primary">{viewMode}</span>
          <span className="text-fg-subtle">Status:</span>
          <span>{status}</span>
          {errorMessage && (
            <>
              <span className="text-danger">Error:</span>
              <span className="text-danger truncate" title={errorMessage}>
                {errorMessage}
              </span>
            </>
          )}
        </div>
      </div>

      {/* Bounding Box */}
      <div className="space-y-1 border-t border-line pt-1.5">
        <div className="text-fg-muted font-sans font-semibold text-[10px] uppercase">Selected Bounds</div>
        {bounds ? (
          <div className="space-y-0.5">
            <div>
              S: {bounds.south.toFixed(4)}, W: {bounds.west.toFixed(4)}
            </div>
            <div>
              N: {bounds.north.toFixed(4)}, E: {bounds.east.toFixed(4)}
            </div>
            {bboxDims && (
              <div className="text-fg-muted">
                Span: {Math.round(bboxDims.widthMeters)}m × {Math.round(bboxDims.heightMeters)}m ({bboxDims.areaKm2.toFixed(2)} km²)
              </div>
            )}
          </div>
        ) : (
          <div className="text-fg-subtle italic">No bounds selected</div>
        )}
      </div>

      {/* Grid Matrix Analysis */}
      <div className="space-y-1 border-t border-line pt-1.5">
        <div className="text-fg-muted font-sans font-semibold text-[10px] uppercase">Raster Matrix (0=road, 1=wall)</div>
        {gridData ? (
          <div className="space-y-0.5">
            <div>
              Dims: {gridData.width} × {gridData.height} ({totalCells.toLocaleString()} cells)
            </div>
            <div>Cell size: ~{gridData.cellSizeMeters.toFixed(1)} m</div>
            <div>
              Walkable cells: {gridData.roadCellCount.toLocaleString()} ({walkablePercent}%)
            </div>
          </div>
        ) : (
          <div className="text-fg-subtle italic">No grid matrix generated</div>
        )}
      </div>

      {/* Connected Components */}
      {componentAnalysis && (
        <div className="space-y-1 border-t border-line pt-1.5">
          <div className="text-fg-muted font-sans font-semibold text-[10px] uppercase">Connectivity Analysis</div>
          <div>Total components: {componentAnalysis.compCount}</div>
          <div>Largest component: {componentAnalysis.largestCompSize.toLocaleString()} cells</div>
          <div>
            Same component:
            <span className={componentAnalysis.sameComponent ? 'text-success font-semibold ml-1' : 'text-danger font-semibold ml-1'}>
              {componentAnalysis.sameComponent ? 'YES' : 'NO (Path Impossible)'}
            </span>
          </div>
        </div>
      )}

      {/* Waypoints & Snapping */}
      <div className="space-y-1 border-t border-line pt-1.5">
        <div className="text-fg-muted font-sans font-semibold text-[10px] uppercase">Waypoints & Snapping</div>
        <div>
          Start Pt:{' '}
          {startPoint ? `(${startPoint.x}, ${startPoint.y})` : 'Not snapped'} | Walkable:{' '}
          <span className={isStartWalkable ? 'text-success' : 'text-danger'}>{isStartWalkable ? 'YES' : 'NO'}</span>
        </div>
        <div>
          End Pt:{' '}
          {endPoint ? `(${endPoint.x}, ${endPoint.y})` : 'Not snapped'} | Walkable:{' '}
          <span className={isEndWalkable ? 'text-success' : 'text-danger'}>{isEndWalkable ? 'YES' : 'NO'}</span>
        </div>
      </div>

      {/* Algorithm Output */}
      <div className="space-y-1 border-t border-line pt-1.5">
        <div className="text-fg-muted font-sans font-semibold text-[10px] uppercase">Algorithm Execution</div>
        {simulationResult ? (
          <div className="space-y-0.5">
            <div>Found: {simulationResult.path.length > 0 ? 'YES' : 'NO'}</div>
            <div>Steps recorded: {simulationResult.steps.length.toLocaleString()}</div>
            <div>Visited count: {simulationResult.visitedCount.toLocaleString()}</div>
            <div>Path length: {simulationResult.pathLength} cells</div>
            <div>Runtime: {simulationResult.runtimeMs.toFixed(1)} ms</div>
          </div>
        ) : (
          <div className="text-fg-subtle italic">No simulation run yet</div>
        )}
      </div>

      {/* Canvas Element Verification */}
      <div className="space-y-1 border-t border-line pt-1.5">
        <div className="text-fg-muted font-sans font-semibold text-[10px] uppercase">Canvas Element in DOM</div>
        <div>Present in DOM: {canvasInfo.inDom ? 'YES' : 'NO'}</div>
        <div>CSS Size: {canvasInfo.cssSize}</div>
        <div>Pixel Size: {canvasInfo.pixelSize}</div>
        <div>DPR: {canvasInfo.dpr} | z-index: {canvasInfo.zIndex}</div>
      </div>
    </div>
  );
}
