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
import { ScenarioOverlay } from '@/domain/scenario/scenarioEngine';
import { MapBounds } from '@/domain/types';
import { GraphRun } from '@/lib/algorithms/graphVersions';
import { RoadGraph } from '@/lib/data/buildGraph';
import { drawRoadFinalPath } from '@/lib/viz/drawFinalPath';
import {
  ViewportBounds,
  drawBaseRoadNetwork,
  drawNodeMarker,
  projectGraphEdges,
} from '@/lib/viz/explorationRenderer';
import { getCanvasThemeColors } from '@/lib/utils/theme';

const createPinIcon = (label: 'S' | 'E', colorVar: string) =>
  L.divIcon({
    className: 'custom-waypoint-marker',
    html: `<div style="width:22px;height:22px;border-radius:50%;background:${colorVar};border:2px solid var(--surface);box-shadow:0 1px 3px rgba(0,0,0,0.35);display:flex;align-items:center;justify-content:center;color:#fff;font-size:10px;font-weight:700;">${label}</div>`,
    iconSize: [22, 22],
    iconAnchor: [11, 11],
  });

function ScenarioCanvasOverlay({
  graph,
  overlay,
  originalRoute,
  updatedRoute,
  startNode,
  endNode,
}: {
  graph: RoadGraph;
  overlay: ScenarioOverlay;
  originalRoute: GraphRun | null;
  updatedRoute: GraphRun | null;
  startNode: number | null;
  endNode: number | null;
}) {
  const map = useMap();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const render = React.useCallback(() => {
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
    const viewport: ViewportBounds = { width: canvas.width, height: canvas.height };
    const zoom = map.getZoom();

    drawBaseRoadNetwork(ctx, graph, projected, colors.road, dpr, viewport, zoom);

    const strokeEdgeList = (
      edgeList: number[],
      color: string,
      width: number,
      dashed: boolean
    ) => {
      if (edgeList.length === 0) return;
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = width * dpr;
      ctx.lineCap = 'round';
      if (dashed) ctx.setLineDash([6 * dpr, 4 * dpr]);
      ctx.beginPath();
      for (const eid of edgeList) {
        if (eid < 0 || eid >= graph.edgeCount) continue;
        const s = projected.offsets[eid];
        const e = projected.offsets[eid + 1];
        if (e - s >= 4) {
          ctx.moveTo(projected.points[s], projected.points[s + 1]);
          for (let p = s + 2; p < e; p += 2) {
            ctx.lineTo(projected.points[p], projected.points[p + 1]);
          }
        }
      }
      ctx.stroke();
      ctx.restore();
    };

    // Draw simulated congested / construction edges (amber/orange solid thick highlight)
    const congestedIds: number[] = [];
    overlay.edgeSpeedMultipliers.forEach((mult, eid) => {
      if (mult < 0.99 && !overlay.closedEdges.has(eid)) congestedIds.push(eid);
    });
    overlay.edgeCostMultipliers.forEach((mult, eid) => {
      if (mult > 1.01 && !overlay.closedEdges.has(eid)) congestedIds.push(eid);
    });
    strokeEdgeList(congestedIds, '#d97706', 3.5, false);

    // Draw closed edges (red dashed highlight for non-color differentiation)
    strokeEdgeList(Array.from(overlay.closedEdges), '#dc2626', 4, true);

    // Draw original baseline route as dashed neutral reference
    if (originalRoute && originalRoute.found && originalRoute.pathEdges.length > 0) {
      strokeEdgeList(Array.from(originalRoute.pathEdges), '#64748b', 3.2, true);
    }

    // Draw active updated route cleanly
    if (updatedRoute && updatedRoute.found && updatedRoute.pathEdges.length > 0) {
      drawRoadFinalPath(ctx, updatedRoute.pathEdges, projected, {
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
  }, [map, graph, overlay, originalRoute, updatedRoute, startNode, endNode]);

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
      render();
    };

    reposition();
    map.on('moveend zoomend resize viewreset', reposition);
    return () => {
      map.off('moveend zoomend resize viewreset', reposition);
      if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
      canvasRef.current = null;
    };
  }, [map, render]);

  useEffect(() => {
    render();
  }, [render]);

  return null;
}

function MapClickListener({ onMapClick }: { onMapClick?: (lat: number, lng: number) => void }) {
  useMapEvents({
    click: (e) => {
      onMapClick?.(e.latlng.lat, e.latlng.lng);
    },
  });
  return null;
}

export interface ScenarioMapCanvasProps {
  graph: RoadGraph;
  bounds: MapBounds;
  overlay: ScenarioOverlay;
  originalRoute: GraphRun | null;
  updatedRoute: GraphRun | null;
  startNode: number | null;
  endNode: number | null;
  onMapClick?: (lat: number, lng: number) => void;
}

export default function ScenarioMapCanvas({
  graph,
  bounds,
  overlay,
  originalRoute,
  updatedRoute,
  startNode,
  endNode,
  onMapClick,
}: ScenarioMapCanvasProps) {
  const center: [number, number] = [
    (bounds.south + bounds.north) / 2,
    (bounds.west + bounds.east) / 2,
  ];
  const startIcon = useMemo(() => createPinIcon('S', 'var(--viz-start)'), []);
  const endIcon = useMemo(() => createPinIcon('E', 'var(--viz-end)'), []);

  return (
    <div className="relative h-80 lg:h-[420px] w-full rounded-md overflow-hidden border border-line bg-surface">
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
        <ScenarioCanvasOverlay
          graph={graph}
          overlay={overlay}
          originalRoute={originalRoute}
          updatedRoute={updatedRoute}
          startNode={startNode}
          endNode={endNode}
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
        <MapClickListener onMapClick={onMapClick} />
      </MapContainer>
    </div>
  );
}
