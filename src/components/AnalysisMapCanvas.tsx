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
import {
  AlternativeRoutesResult,
  IsochroneResult,
  MultiWaypointRouteResult,
  TspExperimentResult,
} from '@/domain/analysis/geospatialAnalysis';
import { MapBounds } from '@/domain/types';
import { RoadGraph } from '@/lib/data/buildGraph';
import { drawRoadFinalPath } from '@/lib/viz/drawFinalPath';
import {
  ViewportBounds,
  drawBaseRoadNetwork,
  drawNodeMarker,
  projectGraphEdges,
} from '@/lib/viz/explorationRenderer';
import { getCanvasThemeColors } from '@/lib/utils/theme';

export type AnalysisModeTab = 'isochrone' | 'components' | 'waypoints' | 'tsp';

const STOP_PALETTE = ['#16a34a', '#2563eb', '#d97706', '#9333ea', '#0891b2', '#dc2626'];
const ISO_COLORS = ['#10b981', '#0ea5e9', '#f59e0b'];
const ALT_COLORS = ['#10b981', '#3b82f6', '#f59e0b', '#8b5cf6', '#ef4444'];

const createStopIcon = (label: string, color: string) =>
  L.divIcon({
    className: 'custom-waypoint-marker',
    html: `<div style="width:22px;height:22px;border-radius:50%;background:${color};border:2px solid var(--surface);box-shadow:0 1px 3px rgba(0,0,0,0.35);display:flex;align-items:center;justify-content:center;color:#fff;font-size:10px;font-weight:700;">${label}</div>`,
    iconSize: [22, 22],
    iconAnchor: [11, 11],
  });

function AnalysisOverlayLayer({
  graph,
  tab,
  stops,
  isochrone,
  multiWaypoint,
  alternatives,
  tspResult,
}: {
  graph: RoadGraph;
  tab: AnalysisModeTab;
  stops: number[];
  isochrone: IsochroneResult | null;
  multiWaypoint: MultiWaypointRouteResult | null;
  alternatives: AlternativeRoutesResult | null;
  tspResult: TspExperimentResult | null;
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

    const drawEdgeBatch = (
      edgeIds: number[],
      stroke: string,
      width: number,
      dashed: boolean = false
    ) => {
      if (edgeIds.length === 0) return;
      ctx.save();
      ctx.strokeStyle = stroke;
      ctx.lineWidth = width * dpr;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      if (dashed) ctx.setLineDash([6 * dpr, 4 * dpr]);
      ctx.beginPath();
      for (const eid of edgeIds) {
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

    if (tab === 'isochrone' && isochrone) {
      for (let b = isochrone.cutoffs.length - 1; b >= 0; b--) {
        const bucketEdges: number[] = [];
        for (let eid = 0; eid < graph.edgeCount; eid++) {
          if (isochrone.edgeBuckets[eid] === b) bucketEdges.push(eid);
        }
        drawEdgeBatch(
          bucketEdges,
          ISO_COLORS[b % ISO_COLORS.length],
          3.4 - b * 0.6,
          b === isochrone.cutoffs.length - 1
        );
      }
    } else if (tab === 'components') {
      // Color largest component neutral green/blue, isolated components distinct warm accent
      const primaryEdges: number[] = [];
      const isolatedEdges: number[] = [];
      const lcc = graph.largestComponentId;
      for (let eid = 0; eid < graph.edgeCount; eid++) {
        const comp = graph.componentIds[graph.edgeFrom[eid]];
        if (comp === lcc) primaryEdges.push(eid);
        else isolatedEdges.push(eid);
      }
      drawEdgeBatch(primaryEdges, colors.visited, 2.0, false);
      drawEdgeBatch(isolatedEdges, '#dc2626', 3.4, true);
    } else if (tab === 'waypoints') {
      if (alternatives && alternatives.found) {
        for (let i = alternatives.routes.length - 1; i >= 1; i--) {
          drawEdgeBatch(
            Array.from(alternatives.routes[i].pathEdges),
            ALT_COLORS[i % ALT_COLORS.length],
            3.0,
            true
          );
        }
        drawRoadFinalPath(ctx, alternatives.routes[0].pathEdges, projected, {
          progress: 1.0,
          colors,
          dpr,
          showPath: true,
        });
      }
      if (multiWaypoint && multiWaypoint.found && !alternatives) {
        drawRoadFinalPath(ctx, multiWaypoint.pathEdges, projected, {
          progress: 1.0,
          colors,
          dpr,
          showPath: true,
        });
      }
    } else if (tab === 'tsp' && tspResult && tspResult.found) {
      drawRoadFinalPath(ctx, tspResult.pathEdges, projected, {
        progress: 1.0,
        colors,
        dpr,
        showPath: true,
      });
    }

    stops.forEach((nodeId, idx) => {
      if (nodeId < 0 || nodeId >= graph.nodeCount) return;
      const pt = map.latLngToContainerPoint([graph.nodeLats[nodeId], graph.nodeLngs[nodeId]]);
      drawNodeMarker(
        ctx,
        pt.x,
        pt.y,
        idx === 0 ? colors.start : STOP_PALETTE[idx % STOP_PALETTE.length],
        colors.surface,
        5,
        dpr
      );
    });
  }, [map, graph, tab, stops, isochrone, multiWaypoint, alternatives, tspResult]);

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

function ClickHandler({ onMapClick }: { onMapClick?: (lat: number, lng: number) => void }) {
  useMapEvents({
    click: (e) => onMapClick?.(e.latlng.lat, e.latlng.lng),
  });
  return null;
}

export interface AnalysisMapCanvasProps {
  graph: RoadGraph;
  bounds: MapBounds;
  tab: AnalysisModeTab;
  stops: number[];
  isochrone: IsochroneResult | null;
  multiWaypoint: MultiWaypointRouteResult | null;
  alternatives: AlternativeRoutesResult | null;
  tspResult: TspExperimentResult | null;
  onMapClick?: (lat: number, lng: number) => void;
}

export default function AnalysisMapCanvas({
  graph,
  bounds,
  tab,
  stops,
  isochrone,
  multiWaypoint,
  alternatives,
  tspResult,
  onMapClick,
}: AnalysisMapCanvasProps) {
  const center: [number, number] = [
    (bounds.south + bounds.north) / 2,
    (bounds.west + bounds.east) / 2,
  ];

  const markerIcons = useMemo(
    () =>
      stops.map((_, idx) =>
        createStopIcon(
          idx === 0 ? 'D' : String(idx),
          idx === 0 ? 'var(--viz-start)' : STOP_PALETTE[idx % STOP_PALETTE.length]
        )
      ),
    [stops]
  );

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
        <AnalysisOverlayLayer
          graph={graph}
          tab={tab}
          stops={stops}
          isochrone={isochrone}
          multiWaypoint={multiWaypoint}
          alternatives={alternatives}
          tspResult={tspResult}
        />
        {stops.map((nodeId, idx) => (
          <Marker
            key={`${idx}-${nodeId}`}
            position={[graph.nodeLats[nodeId], graph.nodeLngs[nodeId]]}
            icon={markerIcons[idx]}
          />
        ))}
        <ClickHandler onMapClick={onMapClick} />
      </MapContainer>
    </div>
  );
}
