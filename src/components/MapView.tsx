'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  MapContainer,
  TileLayer,
  Marker,
  Popup,
  Rectangle,
  useMap,
  useMapEvents,
} from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useSimStore, LatLng } from '@/store/useSimStore';
import { snapToNearestRoad } from '@/lib/data/snapping';
import { RoadCanvasOverlay } from './RoadCanvasOverlay';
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
  const viewMode = useSimStore((s) => s.viewMode);
  const flyToTarget = useSimStore((s) => s.flyToTarget);
  const setFlyToTarget = useSimStore((s) => s.setFlyToTarget);
  const setViewport = useSimStore((s) => s.setViewport);
  const startCoord = useSimStore((s) => s.startCoord);
  const endCoord = useSimStore((s) => s.endCoord);
  const setStartCoord = useSimStore((s) => s.setStartCoord);
  const setEndCoord = useSimStore((s) => s.setEndCoord);
  const snapAndSetStartCoord = useSimStore((s) => s.snapAndSetStartCoord);
  const snapAndSetEndCoord = useSimStore((s) => s.snapAndSetEndCoord);
  const bounds = useSimStore((s) => s.bounds);
  const gridData = useSimStore((s) => s.gridData);
  const isDrawingBox = useSimStore((s) => s.isDrawingBox);
  const setIsDrawingBox = useSimStore((s) => s.setIsDrawingBox);
  const boxStartCoord = useSimStore((s) => s.boxStartCoord);
  const setBoxStartCoord = useSimStore((s) => s.setBoxStartCoord);
  const fetchRoadsForBounds = useSimStore((s) => s.fetchRoadsForBounds);
  const setErrorMessage = useSimStore((s) => s.setErrorMessage);

  const [mousePreview, setMousePreview] = useState<LatLng | null>(null);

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

  useMapEvents({
    moveend: () => {
      const center = map.getCenter();
      setViewport([center.lat, center.lng], map.getZoom());
    },
    mousemove: (e) => {
      if (isDrawingBox && boxStartCoord) {
        setMousePreview({ lat: e.latlng.lat, lng: e.latlng.lng });
      }
    },
    click: (e) => {
      // 1. Box selection mode
      if (isDrawingBox) {
        if (!boxStartCoord) {
          setBoxStartCoord({ lat: e.latlng.lat, lng: e.latlng.lng });
        } else {
          const south = Math.min(boxStartCoord.lat, e.latlng.lat);
          const north = Math.max(boxStartCoord.lat, e.latlng.lat);
          const west = Math.min(boxStartCoord.lng, e.latlng.lng);
          const east = Math.max(boxStartCoord.lng, e.latlng.lng);

          setIsDrawingBox(false);
          setBoxStartCoord(null);
          setMousePreview(null);

          fetchRoadsForBounds({ south, west, north, east });
        }
        return;
      }

      // 2. Waypoint placement mode
      let targetCoord = { lat: e.latlng.lat, lng: e.latlng.lng };

      if (bounds) {
        const isInside =
          targetCoord.lat >= bounds.south &&
          targetCoord.lat <= bounds.north &&
          targetCoord.lng >= bounds.west &&
          targetCoord.lng <= bounds.east;

        if (!isInside) {
          setErrorMessage('Please click on a street inside the highlighted bounding box.');
          return;
        }
      }

      setErrorMessage(null);

      if (viewMode === 'road_network') {
        if (!startCoord) {
          snapAndSetStartCoord(targetCoord);
        } else if (!endCoord) {
          snapAndSetEndCoord(targetCoord);
        }
      } else {
        let targetPoint = null;
        if (gridData) {
          const snapped = snapToNearestRoad(targetCoord, gridData);
          if (snapped) {
            targetCoord = snapped.coord;
            targetPoint = snapped.point;
          }
        }
        if (!startCoord) {
          setStartCoord(targetCoord, targetPoint);
        } else if (!endCoord) {
          setEndCoord(targetCoord, targetPoint);
        }
      }
    },
  });

  return (
    <>
      {/* Box Drawing Preview */}
      {isDrawingBox && boxStartCoord && mousePreview && (
        <Rectangle
          bounds={[
            [Math.min(boxStartCoord.lat, mousePreview.lat), Math.min(boxStartCoord.lng, mousePreview.lng)],
            [Math.max(boxStartCoord.lat, mousePreview.lat), Math.max(boxStartCoord.lng, mousePreview.lng)],
          ]}
          pathOptions={{
            color: 'var(--fg)',
            weight: 1.5,
            dashArray: '4, 4',
            fillColor: 'var(--primary)',
            fillOpacity: 0.1,
          }}
        />
      )}
    </>
  );
}

export default function MapView() {
  useRoadPlayback();

  const viewMode = useSimStore((s) => s.viewMode);
  const center = useSimStore((s) => s.center);
  const zoom = useSimStore((s) => s.zoom);
  const bounds = useSimStore((s) => s.bounds);
  const startCoord = useSimStore((s) => s.startCoord);
  const endCoord = useSimStore((s) => s.endCoord);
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

  const isRoadMode = viewMode === 'road_network';
  const showDualMaps = isRoadMode && compareMode && compareRun !== null;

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

        {/* Render Canvas Overlay based on viewMode */}
        {isRoadMode ? <RoadExplorationCanvas /> : <RoadCanvasOverlay />}

        {/* Start Waypoint */}
        {startCoord && (
          <Marker position={[startCoord.lat, startCoord.lng]} icon={startIcon}>
            <Popup className="custom-popup">
              <div className="text-xs">
                <span className="font-semibold text-fg">Start point</span>
                <div className="font-mono text-[11px] text-fg-subtle">
                  {startCoord.lat.toFixed(5)}, {startCoord.lng.toFixed(5)}
                </div>
              </div>
            </Popup>
          </Marker>
        )}

        {/* End Waypoint */}
        {endCoord && (
          <Marker position={[endCoord.lat, endCoord.lng]} icon={endIcon}>
            <Popup className="custom-popup">
              <div className="text-xs">
                <span className="font-semibold text-fg">Destination</span>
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
