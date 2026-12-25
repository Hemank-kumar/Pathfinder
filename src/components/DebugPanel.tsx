'use client';

import React, { useState, useEffect } from 'react';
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
  const roadGraph = useSimStore((s) => s.roadGraph);
  const startNodeId = useSimStore((s) => s.startNodeId);
  const endNodeId = useSimStore((s) => s.endNodeId);
  const graphRun = useSimStore((s) => s.graphRun);
  const status = useSimStore((s) => s.status);
  const errorMessage = useSimStore((s) => s.errorMessage);
  const travelProfile = useSimStore((s) => s.travelProfile);

  // Poll canvas DOM state every 600ms when debug panel is visible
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

  if (!showDebug) return null;

  const bboxDims = bounds ? computeBBoxDimensionsMeters(bounds) : null;
  const startComp =
    roadGraph && startNodeId !== null && startNodeId < roadGraph.nodeCount
      ? roadGraph.componentIds[startNodeId]
      : -1;
  const endComp =
    roadGraph && endNodeId !== null && endNodeId < roadGraph.nodeCount
      ? roadGraph.componentIds[endNodeId]
      : -1;
  const sameComponent = startComp !== -1 && startComp === endComp;

  return (
    <div
      role="region"
      aria-label="Diagnostic Debug Panel"
      className="fixed top-14 right-4 z-50 bg-surface border border-line-strong rounded-md shadow-sm p-3 text-[11px] font-mono text-fg w-84 max-h-[85vh] overflow-y-auto space-y-2 select-text"
    >
      <div className="flex items-center justify-between border-b border-line pb-1.5 font-sans">
        <div className="flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full bg-warning animate-pulse" />
          <span className="font-semibold text-xs text-fg">Network Diagnostic Panel (?debug=1)</span>
        </div>
        <button
          type="button"
          onClick={() => setShowDebug(false)}
          className="text-fg-subtle hover:text-fg text-xs px-1"
        >
          ×
        </button>
      </div>

      {/* Mode & Status */}
      <div className="space-y-1">
        <div className="text-fg-muted font-sans font-semibold text-[10px] uppercase">Simulation State</div>
        <div className="grid grid-cols-2 gap-x-2">
          <span className="text-fg-subtle">Profile:</span>
          <span className="font-semibold text-primary">{travelProfile}</span>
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
            <div>S: {bounds.south.toFixed(4)}, W: {bounds.west.toFixed(4)}</div>
            <div>N: {bounds.north.toFixed(4)}, E: {bounds.east.toFixed(4)}</div>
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

      {/* Vector Road Graph Analysis */}
      <div className="space-y-1 border-t border-line pt-1.5">
        <div className="text-fg-muted font-sans font-semibold text-[10px] uppercase">OSM Road Graph</div>
        {roadGraph ? (
          <div className="space-y-0.5">
            <div>Nodes: {roadGraph.nodeCount.toLocaleString()}</div>
            <div>Directed edges: {roadGraph.edgeCount.toLocaleString()}</div>
            <div>Connected components: {roadGraph.componentCount}</div>
            <div>Turn restrictions: {roadGraph.turnRestrictions.length}</div>
          </div>
        ) : (
          <div className="text-fg-subtle italic">No road graph loaded</div>
        )}
      </div>

      {/* Waypoints & Snapping */}
      <div className="space-y-1 border-t border-line pt-1.5">
        <div className="text-fg-muted font-sans font-semibold text-[10px] uppercase">Waypoints & Connectivity</div>
        <div>Start node: {startNodeId !== null ? `#${startNodeId} (comp ${startComp})` : 'Unset'}</div>
        <div>End node: {endNodeId !== null ? `#${endNodeId} (comp ${endComp})` : 'Unset'}</div>
        {startNodeId !== null && endNodeId !== null && (
          <div>
            Same component:
            <span className={sameComponent ? 'text-success font-semibold ml-1' : 'text-danger font-semibold ml-1'}>
              {sameComponent ? 'YES' : 'NO'}
            </span>
          </div>
        )}
      </div>

      {/* Algorithm Output */}
      <div className="space-y-1 border-t border-line pt-1.5">
        <div className="text-fg-muted font-sans font-semibold text-[10px] uppercase">Graph Execution</div>
        {graphRun ? (
          <div className="space-y-0.5">
            <div>Found: {graphRun.found ? 'YES' : 'NO'}</div>
            <div>Events recorded: {graphRun.edgeIds.length.toLocaleString()}</div>
            <div>Visited nodes: {graphRun.visitedNodeCount.toLocaleString()}</div>
            <div>Path edges: {graphRun.pathEdges.length}</div>
            <div>Runtime: {graphRun.runtimeMs.toFixed(1)} ms</div>
          </div>
        ) : (
          <div className="text-fg-subtle italic">No search run yet</div>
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