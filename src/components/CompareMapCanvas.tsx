'use client';

import React, { useEffect, useMemo, useRef } from 'react';
import {
  TileLayer,
  Marker,
  Rectangle,
  useMap,
  useMapEvents,
} from 'react-leaflet';
import { SafeMapContainer as MapContainer } from './SafeMapContainer';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { ComparisonEntry } from '@/domain/comparison/comparisonEngine';
import { MapBounds } from '@/domain/types';
import { RoadGraph } from '@/lib/data/buildGraph';
import { drawRoadFinalPath } from '@/lib/viz/drawFinalPath';
import {
  ProjectedGeometry,
  ViewportBounds,
  drawBaseRoadNetwork,
  drawBatchedEdges,
  drawNodeMarker,
  projectGraphEdges,
} from '@/lib/viz/explorationRenderer';
import { getCanvasThemeColors } from '@/lib/utils/theme';

const createMarkerIcon = (label: 'S' | 'E', colorVar: string) =>
  L.divIcon({
    className: 'custom-waypoint-marker',
    html: `<div style="width:22px;height:22px;border-radius:50%;background:${colorVar};border:2px solid var(--surface);box-shadow:0 1px 3px rgba(0,0,0,0.35);display:flex;align-items:center;justify-content:center;color:#fff;font-size:10px;font-weight:700;">${label}</div>`,
    iconSize: [22, 22],
    iconAnchor: [11, 11],
  });

interface PanelCanvasProps {
  graph: RoadGraph;
  entry: ComparisonEntry;
  playbackIndex: number;
  startNode: number | null;
  endNode: number | null;
  heatmapMode: boolean;
  darkMode: boolean;
  colorBlindPalette: boolean;
}

function PanelCanvasLayer({
  graph,
  entry,
  playbackIndex,
  startNode,
  endNode,
  heatmapMode,
  darkMode,
  colorBlindPalette,
}: PanelCanvasProps) {
  const map = useMap();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const projectedRef = useRef<ProjectedGeometry | null>(null);

  const renderPanel = React.useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const size = map.getSize();
    const dpr = window.devicePixelRatio || 1;
    const targetW = Math.floor(size.x * dpr);
    const targetH = Math.floor(size.y * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
      canvas.style.width = `${size.x}px`;
      canvas.style.height = `${size.y}px`;
    }

    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const colors = getCanvasThemeColors();
    const projected = projectGraphEdges(
      graph,
      (lat, lng) => map.latLngToContainerPoint([lat, lng]),
      dpr
    );
    projectedRef.current = projected;
    const zoom = map.getZoom();
    const viewport: ViewportBounds = {
      width: canvas.width,
      height: canvas.height,
    };

    drawBaseRoadNetwork(ctx, graph, projected, colors.road, dpr, viewport, zoom);

    const { run } = entry;
    const limit = Math.max(0, Math.min(playbackIndex, run.edgeIds.length));

    if (heatmapMode && limit > 0) {
      // Aggregate visit/relaxation frequency per edge for exploration heatmap
      const edgeHits = new Map<number, number>();
      let maxHits = 1;
      for (let i = 0; i < limit; i++) {
        const eid = run.edgeIds[i];
        const next = (edgeHits.get(eid) ?? 0) + 1;
        edgeHits.set(eid, next);
        if (next > maxHits) maxHits = next;
      }

      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      edgeHits.forEach((hits, eid) => {
        const bbox = projected.edgeBBoxes;
        const b4 = eid * 4;
        if (
          bbox[b4 + 2] < 0 ||
          bbox[b4] > viewport.width ||
          bbox[b4 + 3] < 0 ||
          bbox[b4 + 1] > viewport.height
        ) {
          return;
        }
        const t = Math.min(1, hits / Math.max(2, maxHits));
        ctx.strokeStyle = colorBlindPalette
          ? `rgba(213, 94, 0, ${0.35 + t * 0.6})`
          : `rgba(239, 68, 68, ${0.28 + t * 0.65})`;
        ctx.lineWidth = (zoom >= 16 ? 2.5 + t * 3 : 1.5 + t * 2.5) * dpr;
        ctx.beginPath();
        const ptsStart = projected.offsets[eid];
        const ptsEnd = projected.offsets[eid + 1];
        if (ptsEnd - ptsStart >= 4) {
          ctx.moveTo(projected.points[ptsStart], projected.points[ptsStart + 1]);
          for (let p = ptsStart + 2; p < ptsEnd; p += 2) {
            ctx.lineTo(projected.points[p], projected.points[p + 1]);
          }
        }
        ctx.stroke();
      });
      ctx.restore();
    } else if (limit > 0) {
      const frontierStart = Math.max(0, limit - 25);
      drawBatchedEdges(
        ctx,
        run.edgeIds,
        0,
        frontierStart,
        projected,
        colors.visited,
        zoom >= 16 ? 2.5 : 1.7,
        dpr,
        viewport
      );
      drawBatchedEdges(
        ctx,
        run.edgeIds,
        frontierStart,
        limit,
        projected,
        colors.frontier,
        zoom >= 16 ? 3.2 : 2.3,
        dpr,
        viewport
      );
    }

    // Draw final path when playback reaches completion or recording was 'none'
    const showFinal =
      run.found &&
      run.pathNodes.length >= 2 &&
      (run.edgeIds.length === 0 || limit >= run.edgeIds.length);
    if (showFinal) {
      drawRoadFinalPath(ctx, run.pathEdges, projected, {
        progress: 1.0,
        colors,
        dpr,
        showPath: true,
      });
    }

    if (startNode !== null) {
      const pt = map.latLngToContainerPoint([graph.nodeLats[startNode], graph.nodeLngs[startNode]]);
      drawNodeMarker(ctx, pt.x, pt.y, colors.start, colors.surface, 5, dpr);
    }
    if (endNode !== null) {
      const pt = map.latLngToContainerPoint([graph.nodeLats[endNode], graph.nodeLngs[endNode]]);
      drawNodeMarker(ctx, pt.x, pt.y, colors.end, colors.surface, 5, dpr);
    }
  }, [map, graph, entry, playbackIndex, startNode, endNode, heatmapMode, colorBlindPalette]);

  useEffect(() => {
    const pane = map.getPanes().overlayPane;
    const canvas = document.createElement('canvas');
    canvas.style.position = 'absolute';
    canvas.style.top = '0';
    canvas.style.left = '0';
    canvas.style.pointerEvents = 'none';
    canvas.style.zIndex = '450';
    pane.appendChild(canvas);
    canvasRef.current = canvas;

    const reposition = () => {
      const topLeft = map.containerPointToLayerPoint([0, 0]);
      L.DomUtil.setPosition(canvas, topLeft);
      renderPanel();
    };

    reposition();
    map.on('moveend zoomend resize viewreset', reposition);
    return () => {
      map.off('moveend zoomend resize viewreset', reposition);
      if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
      canvasRef.current = null;
    };
  }, [map, renderPanel]);

  useEffect(() => {
    renderPanel();
  }, [renderPanel, darkMode]);

  return null;
}

function CompareMapSync({
  index,
  mapsRef,
  isSyncingRef,
  onMapClick,
}: {
  index: number;
  mapsRef: React.MutableRefObject<Array<L.Map | null>>;
  isSyncingRef: React.MutableRefObject<boolean>;
  onMapClick?: (lat: number, lng: number) => void;
}) {
  const map = useMap();

  useEffect(() => {
    const list = mapsRef.current;
    list[index] = map;
    return () => {
      list[index] = null;
    };
  }, [map, index, mapsRef]);

  useMapEvents({
    moveend: () => {
      if (isSyncingRef.current) return;
      isSyncingRef.current = true;
      const center = map.getCenter();
      const z = map.getZoom();
      mapsRef.current.forEach((other, idx) => {
        if (idx !== index && other) {
          other.setView(center, z, { animate: false });
        }
      });
      setTimeout(() => {
        isSyncingRef.current = false;
      }, 40);
    },
    click: (e) => {
      onMapClick?.(e.latlng.lat, e.latlng.lng);
    },
  });

  return null;
}

export interface CompareMapGridProps {
  graph: RoadGraph;
  bounds: MapBounds;
  entries: ComparisonEntry[];
  playbackIndices: number[];
  startNode: number | null;
  endNode: number | null;
  heatmapMode: boolean;
  darkMode: boolean;
  colorBlindPalette: boolean;
  onMapClick?: (lat: number, lng: number) => void;
}

export default function CompareMapCanvas({
  graph,
  bounds,
  entries,
  playbackIndices,
  startNode,
  endNode,
  heatmapMode,
  darkMode,
  colorBlindPalette,
  onMapClick,
}: CompareMapGridProps) {
  const mapsRef = useRef<Array<L.Map | null>>([]);
  const isSyncingRef = useRef(false);

  const center: [number, number] = [
    (bounds.south + bounds.north) / 2,
    (bounds.west + bounds.east) / 2,
  ];
  const startIcon = useMemo(() => createMarkerIcon('S', 'var(--viz-start)'), []);
  const endIcon = useMemo(() => createMarkerIcon('E', 'var(--viz-end)'), []);

  const gridColsClass =
    entries.length <= 1
      ? 'grid-cols-1'
      : entries.length === 2
      ? 'grid-cols-1 md:grid-cols-2'
      : 'grid-cols-1 md:grid-cols-2';

  return (
    <div className={`grid ${gridColsClass} gap-3 w-full`}>
      {entries.map((entry, idx) => {
        const currentStep = playbackIndices[idx] ?? 0;
        const totalSteps = entry.run.edgeIds.length;
        return (
          <div
            key={entry.algorithm}
            className="flex flex-col bg-surface border border-line rounded-md overflow-hidden"
          >
            <div className="px-3 py-2 border-b border-line bg-surface-2 flex items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 min-w-0">
                <span className="font-semibold text-fg truncate">{entry.name}</span>
                {entry.optimalityGapPercent !== null && (
                  <span className="font-mono text-[10px] px-1.5 py-0.5 rounded border border-line bg-surface text-fg-muted">
                    {entry.optimalityGapPercent === 0
                      ? 'Optimal'
                      : `+${entry.optimalityGapPercent}% gap`}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-3 font-mono text-[11px] text-fg-subtle shrink-0">
                <span>Compute: {entry.run.runtimeMs.toFixed(2)} ms</span>
                <span>
                  Replay: {Math.min(currentStep, totalSteps).toLocaleString()} /{' '}
                  {totalSteps.toLocaleString()}
                </span>
              </div>
            </div>

            <div className="relative h-72 w-full">
              <MapContainer
                center={center}
                zoom={15}
                scrollWheelZoom={true}
                className="w-full h-full z-0 outline-none"
              >
                <TileLayer
                  attribution="&copy; OpenStreetMap contributors"
                  url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                  maxZoom={19}
                />
                <Rectangle
                  bounds={[
                    [bounds.south, bounds.west],
                    [bounds.north, bounds.east],
                  ]}
                  pathOptions={{
                    color: 'var(--fg)',
                    weight: 1,
                    dashArray: '4, 4',
                    fillOpacity: 0.03,
                  }}
                />
                <PanelCanvasLayer
                  graph={graph}
                  entry={entry}
                  playbackIndex={currentStep}
                  startNode={startNode}
                  endNode={endNode}
                  heatmapMode={heatmapMode}
                  darkMode={darkMode}
                  colorBlindPalette={colorBlindPalette}
                />
                {startNode !== null && (
                  <Marker
                    position={[graph.nodeLats[startNode], graph.nodeLngs[startNode]]}
                    icon={startIcon}
                  />
                )}
                {endNode !== null && (
                  <Marker
                    position={[graph.nodeLats[endNode], graph.nodeLngs[endNode]]}
                    icon={endIcon}
                  />
                )}
                <CompareMapSync
                  index={idx}
                  mapsRef={mapsRef}
                  isSyncingRef={isSyncingRef}
                  onMapClick={onMapClick}
                />
              </MapContainer>
            </div>
          </div>
        );
      })}
    </div>
  );
}
