'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  TileLayer,
  Marker,
  Popup,
  Rectangle,
  useMap,
  useMapEvents,
} from 'react-leaflet';
import { SafeMapContainer as MapContainer } from './SafeMapContainer';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useSimStore, LatLng } from '@/store/useSimStore';
import {
  MIN_BOX_SPAN_DEG,
  evaluatePostBoxLoad,
} from '@/domain/routing/boxOrchestration';
import { RoadExplorationCanvas } from './RoadExplorationCanvas';
import { useRoadPlayback } from '@/lib/viz/useRoadPlayback';

// Fix Leaflet standard icons in Next.js/bundler environments
delete (L.Icon.Default.prototype as unknown as { _getIconUrl?: unknown })._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png',
  iconUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png',
  shadowUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png',
});

// Create flat, clean circle markers per Section 5.9:
const createWaypointIcon = (type: 'start' | 'end') => {
  const isStart = type === 'start';
  const colorVar = isStart ? 'var(--viz-start)' : 'var(--viz-end)';
  const label = isStart ? 'S' : 'E';

  return L.divIcon({
    className: 'custom-waypoint-marker',
    html: `
      <div style="
        width: 24px;
        height: 24px;
        border-radius: 50%;
        background-color: ${colorVar};
        border: 2px solid var(--surface);
        box-shadow: 0 2px 4px rgba(0,0,0,0.35);
        display: flex;
        align-items: center;
        justify-content: center;
        color: #ffffff;
        font-family: ui-sans-serif, system-ui, sans-serif;
        font-size: 11px;
        font-weight: 700;
        line-height: 1;
      ">
        ${label}
      </div>
    `,
    iconSize: [24, 24],
    iconAnchor: [12, 12],
  });
};

function MapController() {
  const map = useMap();
  const flyToTarget = useSimStore((s) => s.flyToTarget);
  const setFlyToTarget = useSimStore((s) => s.setFlyToTarget);
  const setViewport = useSimStore((s) => s.setViewport);
  const placementTarget = useSimStore((s) => s.placementTarget);
  const setPlacementTarget = useSimStore((s) => s.setPlacementTarget);
  const startCoord = useSimStore((s) => s.startCoord);
  const endCoord = useSimStore((s) => s.endCoord);
  const snapAndSetStartCoord = useSimStore((s) => s.snapAndSetStartCoord);
  const snapAndSetEndCoord = useSimStore((s) => s.snapAndSetEndCoord);
  const isDrawingBox = useSimStore((s) => s.isDrawingBox);
  const setIsDrawingBox = useSimStore((s) => s.setIsDrawingBox);
  const boxStartCoord = useSimStore((s) => s.boxStartCoord);
  const setBoxStartCoord = useSimStore((s) => s.setBoxStartCoord);
  const fetchRoadsForBounds = useSimStore((s) => s.fetchRoadsForBounds);
  const setErrorMessage = useSimStore((s) => s.setErrorMessage);

  const [mousePreview, setMousePreview] = useState<LatLng | null>(null);
  const [dragPreviewOrigin, setDragPreviewOrigin] = useState<LatLng | null>(null);
  const dragStartRef = useRef<LatLng | null>(null);
  const suppressNextClickRef = useRef(false);

  // Lock map panning/zooming while drawing a custom rectangle and support ESC cancellation
  useEffect(() => {
    if (!isDrawingBox) {
      map.dragging.enable();
      map.doubleClickZoom.enable();
      dragStartRef.current = null;
      suppressNextClickRef.current = false;
      return;
    }

    map.dragging.disable();
    map.doubleClickZoom.disable();

    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape' || ev.code === 'Escape') {
        ev.preventDefault();
        dragStartRef.current = null;
        suppressNextClickRef.current = false;
        setDragPreviewOrigin(null);
        setMousePreview(null);
        setBoxStartCoord(null);
        setIsDrawingBox(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      map.dragging.enable();
      map.doubleClickZoom.enable();
      dragStartRef.current = null;
      suppressNextClickRef.current = false;
    };
  }, [isDrawingBox, map, setBoxStartCoord, setIsDrawingBox]);

  // Handle flyTo animation when user selects from search bar or preset
  useEffect(() => {
    if (flyToTarget) {
      map.flyTo([flyToTarget.lat, flyToTarget.lng], flyToTarget.zoom ?? 15, {
        duration: 1.5,
      });
      const timer = setTimeout(() => setFlyToTarget(null), 1600);
      return () => clearTimeout(timer);
    }
  }, [flyToTarget, map, setFlyToTarget]);

  const finishDrawnRectangle = async (a: LatLng, b: LatLng) => {
    const rawLatSpan = Math.abs(a.lat - b.lat);
    const rawLngSpan = Math.abs(a.lng - b.lng);
    let south = Math.min(a.lat, b.lat);
    let north = Math.max(a.lat, b.lat);
    let west = Math.min(a.lng, b.lng);
    let east = Math.max(a.lng, b.lng);

    setIsDrawingBox(false);
    setBoxStartCoord(null);
    setDragPreviewOrigin(null);
    setMousePreview(null);
    dragStartRef.current = null;

    if (map.distance([a.lat, a.lng], [b.lat, b.lng]) <= 15) {
      setErrorMessage(
        `Rectangle too tiny (${rawLatSpan.toFixed(5)}° × ${rawLngSpan.toFixed(5)}°) — minimum required size is ${MIN_BOX_SPAN_DEG.toFixed(5)}° × ${MIN_BOX_SPAN_DEG.toFixed(5)}° (~15m).`
      );
      return;
    }

    // Ensure intentional thin horizontal or vertical drags satisfy /api/roads min span (> 0.0001°)
    if (north - south < 0.0002) {
      const mid = (south + north) / 2;
      south = mid - 0.00015;
      north = mid + 0.00015;
    }
    if (east - west < 0.0002) {
      const mid = (west + east) / 2;
      west = mid - 0.00015;
      east = mid + 0.00015;
    }

    const hadEndpoints = Boolean(startCoord || endCoord);
    const ok = await fetchRoadsForBounds(
      { south, west, north, east },
      { preserveEndpoints: hadEndpoints }
    );

    const postState = useSimStore.getState();
    const evalRes = evaluatePostBoxLoad({
      fetchOk: ok,
      graphNodeCount: postState.roadGraph?.nodeCount ?? 0,
      startCoord: postState.startCoord,
      endCoord: postState.endCoord,
      startNodeId: postState.startNodeId,
      endNodeId: postState.endNodeId,
      bounds: postState.bounds,
      fullSweepMode: postState.fullSweepMode,
    });

    if (evalRes.autoRun) {
      postState.runGraphSearch();
    } else if (evalRes.hint) {
      postState.setToastMessage(evalRes.hint);
    }
  };

  useMapEvents({
    moveend: () => {
      const center = map.getCenter();
      setViewport([center.lat, center.lng], map.getZoom());
    },
    mousedown: (e) => {
      if (!isDrawingBox) return;
      const pt = { lat: e.latlng.lat, lng: e.latlng.lng };
      dragStartRef.current = pt;
      if (!boxStartCoord) {
        setDragPreviewOrigin(pt);
        setMousePreview(pt);
      }
    },
    mousemove: (e) => {
      if (isDrawingBox && (boxStartCoord || dragStartRef.current)) {
        setMousePreview({ lat: e.latlng.lat, lng: e.latlng.lng });
      }
    },
    mouseup: (e) => {
      if (!isDrawingBox || !dragStartRef.current) return;
      const startPt = dragStartRef.current;
      const endPt = { lat: e.latlng.lat, lng: e.latlng.lng };
      const distMeters = map.distance([startPt.lat, startPt.lng], [endPt.lat, endPt.lng]);
      dragStartRef.current = null;
      setDragPreviewOrigin(null);

      // Drag gesture (> 15m): finish immediately and suppress synthetic trailing click
      if (distMeters > 15) {
        suppressNextClickRef.current = true;
        void finishDrawnRectangle(startPt, endPt);
      }
    },
    click: (e) => {
      if (suppressNextClickRef.current) {
        suppressNextClickRef.current = false;
        return;
      }

      // 1. Two-corner click mode: 1st click sets corner 1, 2nd click finishes
      if (isDrawingBox) {
        const pt = { lat: e.latlng.lat, lng: e.latlng.lng };
        if (!boxStartCoord) {
          setBoxStartCoord(pt);
          setMousePreview(pt);
        } else {
          void finishDrawnRectangle(boxStartCoord, pt);
        }
        return;
      }

      // 2. Real-street waypoint placement (click anywhere inside or outside box)
      const targetCoord = { lat: e.latlng.lat, lng: e.latlng.lng };
      setErrorMessage(null);

      const assignStart =
        placementTarget === 'start' || (placementTarget === 'auto' && !startCoord);

      if (assignStart) {
        snapAndSetStartCoord(targetCoord);
        if (placementTarget === 'start') setPlacementTarget('auto');
      } else {
        snapAndSetEndCoord(targetCoord);
        if (placementTarget === 'end') setPlacementTarget('auto');
      }
    },
  });

  const previewOrigin = boxStartCoord ?? dragPreviewOrigin;

  return (
    <>
      {/* Box Drawing Preview */}
      {isDrawingBox && previewOrigin && mousePreview && (
        <Rectangle
          bounds={[
            [Math.min(previewOrigin.lat, mousePreview.lat), Math.min(previewOrigin.lng, mousePreview.lng)],
            [Math.max(previewOrigin.lat, mousePreview.lat), Math.max(previewOrigin.lng, mousePreview.lng)],
          ]}
          pathOptions={{
            color: 'var(--fg)',
            weight: 1.5,
            dashArray: '4, 4',
            fillColor: 'var(--primary)',
            fillOpacity: 0.1,
            interactive: false,
          }}
        />
      )}
    </>
  );
}

function SyncViewportController({
  slot,
  mapsRef,
  isSyncingRef,
}: {
  slot: 'primary' | 'secondary';
  mapsRef: React.MutableRefObject<{ primary: L.Map | null; secondary: L.Map | null }>;
  isSyncingRef: React.MutableRefObject<boolean>;
}) {
  const map = useMap();

  useEffect(() => {
    const maps = mapsRef.current;
    maps[slot] = map;
    return () => {
      if (maps[slot] === map) {
        maps[slot] = null;
      }
    };
  }, [map, slot, mapsRef]);

  useMapEvents({
    move: () => {
      if (isSyncingRef.current) return;
      const other = mapsRef.current[slot === 'primary' ? 'secondary' : 'primary'];
      if (!other) return;
      isSyncingRef.current = true;
      other.setView(map.getCenter(), map.getZoom(), { animate: false });
      isSyncingRef.current = false;
    },
    zoom: () => {
      if (isSyncingRef.current) return;
      const other = mapsRef.current[slot === 'primary' ? 'secondary' : 'primary'];
      if (!other) return;
      isSyncingRef.current = true;
      other.setView(map.getCenter(), map.getZoom(), { animate: false });
      isSyncingRef.current = false;
    },
  });

  return null;
}

export default function MapView() {
  useRoadPlayback();

  const dualMapsRef = useRef<{ primary: L.Map | null; secondary: L.Map | null }>({
    primary: null,
    secondary: null,
  });
  const isSyncingViewportRef = useRef(false);

  const center = useSimStore((s) => s.center);
  const zoom = useSimStore((s) => s.zoom);
  const bounds = useSimStore((s) => s.bounds);
  const startCoord = useSimStore((s) => s.startCoord);
  const endCoord = useSimStore((s) => s.endCoord);
  const snapAndSetStartCoord = useSimStore((s) => s.snapAndSetStartCoord);
  const snapAndSetEndCoord = useSimStore((s) => s.snapAndSetEndCoord);
  const isDrawingBox = useSimStore((s) => s.isDrawingBox);
  const algorithm = useSimStore((s) => s.algorithm);
  const compareMode = useSimStore((s) => s.compareMode);
  const compareAlgorithm = useSimStore((s) => s.compareAlgorithm);
  const graphRun = useSimStore((s) => s.graphRun);
  const compareRun = useSimStore((s) => s.compareRun);

  const startIcon = useMemo(() => createWaypointIcon('start'), []);
  const endIcon = useMemo(() => createWaypointIcon('end'), []);

  const tileUrl = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
  const attribution =
    '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors';

  const showDualMaps = compareMode && compareRun !== null;

  if (showDualMaps) {
    return (
      <div className="grid grid-cols-1 md:grid-cols-2 w-full h-full divide-y md:divide-y-0 md:divide-x divide-line select-none">
        {/* Left Map: Primary Algorithm */}
        <div className="relative w-full h-full min-h-[300px]">
          <MapContainer
            center={center}
            zoom={zoom}
            scrollWheelZoom={true}
            className="w-full h-full z-0 outline-none"
            zoomControl={true}
          >
            <TileLayer attribution={attribution} url={tileUrl} maxZoom={19} />
            {bounds && (
              <Rectangle
                bounds={[
                  [bounds.south, bounds.west],
                  [bounds.north, bounds.east],
                ]}
                pathOptions={{
                  color: 'var(--fg)',
                  weight: 1.5,
                  dashArray: '5, 5',
                  fillColor: 'var(--fg)',
                  fillOpacity: 0.04,
                  interactive: false,
                }}
              />
            )}
            <RoadExplorationCanvas customRun={graphRun} label={`Primary: ${algorithm.toUpperCase()}`} />
            {startCoord && (
              <Marker position={[startCoord.lat, startCoord.lng]} icon={startIcon} />
            )}
            {endCoord && (
              <Marker position={[endCoord.lat, endCoord.lng]} icon={endIcon} />
            )}
            <SyncViewportController
              slot="primary"
              mapsRef={dualMapsRef}
              isSyncingRef={isSyncingViewportRef}
            />
            <MapController />
          </MapContainer>
        </div>

        {/* Right Map: Compare Algorithm */}
        <div className="relative w-full h-full min-h-[300px]">
          <MapContainer
            center={center}
            zoom={zoom}
            scrollWheelZoom={true}
            className="w-full h-full z-0 outline-none"
            zoomControl={true}
          >
            <TileLayer attribution={attribution} url={tileUrl} maxZoom={19} />
            {bounds && (
              <Rectangle
                bounds={[
                  [bounds.south, bounds.west],
                  [bounds.north, bounds.east],
                ]}
                pathOptions={{
                  color: 'var(--fg)',
                  weight: 1.5,
                  dashArray: '5, 5',
                  fillColor: 'var(--fg)',
                  fillOpacity: 0.04,
                  interactive: false,
                }}
              />
            )}
            <RoadExplorationCanvas
              customRun={compareRun}
              label={`Compare: ${compareAlgorithm.toUpperCase()}`}
              isSecondary
            />
            {startCoord && (
              <Marker position={[startCoord.lat, startCoord.lng]} icon={startIcon} />
            )}
            {endCoord && (
              <Marker position={[endCoord.lat, endCoord.lng]} icon={endIcon} />
            )}
            <SyncViewportController
              slot="secondary"
              mapsRef={dualMapsRef}
              isSyncingRef={isSyncingViewportRef}
            />
          </MapContainer>
        </div>
      </div>
    );
  }

  return (
    <div className={`relative w-full h-full ${isDrawingBox ? 'cursor-crosshair' : ''}`}>
      <MapContainer
        center={center}
        zoom={zoom}
        scrollWheelZoom={true}
        className="w-full h-full z-0 outline-none"
        zoomControl={true}
      >
        <TileLayer attribution={attribution} url={tileUrl} maxZoom={19} />

        {/* Selected Bounding Box Outline */}
        {bounds && (
          <Rectangle
            bounds={[
              [bounds.south, bounds.west],
              [bounds.north, bounds.east],
            ]}
            pathOptions={{
              color: 'var(--fg)',
              weight: 1.5,
              dashArray: '5, 5',
              fillColor: 'var(--fg)',
              fillOpacity: 0.04,
            }}
          />
        )}

        {/* Render Vector Street Network Canvas (never a raster grid overlay on the map) */}
        <RoadExplorationCanvas />

        {/* Start Waypoint (draggable anywhere) */}
        {startCoord && (
          <Marker
            position={[startCoord.lat, startCoord.lng]}
            icon={startIcon}
            draggable={!isDrawingBox}
            eventHandlers={{
              dragend: (ev) => {
                const latLng = ev.target.getLatLng();
                snapAndSetStartCoord({ lat: latLng.lat, lng: latLng.lng });
              },
            }}
          >
            <Popup className="custom-popup">
              <div className="text-xs">
                <span className="font-semibold text-fg">Start point (drag to move)</span>
                <div className="font-mono text-[11px] text-fg-subtle">
                  {startCoord.lat.toFixed(5)}, {startCoord.lng.toFixed(5)}
                </div>
              </div>
            </Popup>
          </Marker>
        )}

        {/* End Waypoint (draggable anywhere) */}
        {endCoord && (
          <Marker
            position={[endCoord.lat, endCoord.lng]}
            icon={endIcon}
            draggable={!isDrawingBox}
            eventHandlers={{
              dragend: (ev) => {
                const latLng = ev.target.getLatLng();
                snapAndSetEndCoord({ lat: latLng.lat, lng: latLng.lng });
              },
            }}
          >
            <Popup className="custom-popup">
              <div className="text-xs">
                <span className="font-semibold text-fg">Destination (drag to move)</span>
                <div className="font-mono text-[11px] text-fg-subtle">
                  {endCoord.lat.toFixed(5)}, {endCoord.lng.toFixed(5)}
                </div>
              </div>
            </Popup>
          </Marker>
        )}

        <MapController />
      </MapContainer>
    </div>
  );
}
