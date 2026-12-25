import { LatLng, MapBounds } from '@/domain/types';
import { computeBBoxDimensionsMeters } from '@/lib/data/geo';
import { RoadGraph } from '@/lib/data/buildGraph';
import { GraphRun } from '@/lib/algorithms/graphVersions';

export const MIN_BOX_SPAN_DEG = 0.00015;
export const MAX_BOX_AREA_KM2 = 1200;

export interface BoxValidationResult {
  valid: boolean;
  reason?: string;
  latSpan: number;
  lngSpan: number;
  areaKm2: number;
}

/**
 * Validates geographic bounding-box dimensions and area before road extraction.
 */
export function validateBoxBounds(bounds: MapBounds): BoxValidationResult {
  const latSpan = bounds.north - bounds.south;
  const lngSpan = bounds.east - bounds.west;

  if (
    !Number.isFinite(latSpan) ||
    !Number.isFinite(lngSpan) ||
    latSpan <= 0 ||
    lngSpan <= 0 ||
    bounds.south < -90 ||
    bounds.north > 90 ||
    bounds.west < -180 ||
    bounds.east > 180
  ) {
    return {
      valid: false,
      reason: 'Invalid bounding box coordinates (-90..90 lat, -180..180 lng).',
      latSpan: Number.isFinite(latSpan) ? latSpan : 0,
      lngSpan: Number.isFinite(lngSpan) ? lngSpan : 0,
      areaKm2: 0,
    };
  }

  const { areaKm2 } = computeBBoxDimensionsMeters(bounds);

  if (latSpan < MIN_BOX_SPAN_DEG || lngSpan < MIN_BOX_SPAN_DEG) {
    return {
      valid: false,
      reason: `Selected box (${latSpan.toFixed(5)}° × ${lngSpan.toFixed(5)}°) is smaller than the minimum ${MIN_BOX_SPAN_DEG.toFixed(5)}° × ${MIN_BOX_SPAN_DEG.toFixed(5)}° (~15m) required size.`,
      latSpan,
      lngSpan,
      areaKm2,
    };
  }

  if (areaKm2 > MAX_BOX_AREA_KM2) {
    return {
      valid: false,
      reason: `Selected region (~${Math.round(areaKm2).toLocaleString()} km²) exceeds the ${MAX_BOX_AREA_KM2.toLocaleString()} km² max fetch limit. Please draw a smaller box.`,
      latSpan,
      lngSpan,
      areaKm2,
    };
  }

  return {
    valid: true,
    latSpan,
    lngSpan,
    areaKm2,
  };
}

/**
 * Pure containment check for a coordinate against an optional bounding box.
 */
export function isCoordInsideBounds(
  coord: LatLng | null,
  bounds: MapBounds | null,
  epsilon: number = 1e-5
): boolean {
  if (!coord || !bounds) return false;
  return (
    coord.lat >= bounds.south - epsilon &&
    coord.lat <= bounds.north + epsilon &&
    coord.lng >= bounds.west - epsilon &&
    coord.lng <= bounds.east + epsilon
  );
}

/**
 * Checks whether all required endpoints sit inside the loaded bounding box.
 */
export function areEndpointsInsideBounds(
  startCoord: LatLng | null,
  endCoord: LatLng | null,
  bounds: MapBounds | null,
  fullSweepMode: boolean = false
): boolean {
  if (!bounds || !startCoord) return false;
  if (!isCoordInsideBounds(startCoord, bounds)) return false;
  if (!fullSweepMode) {
    if (!endCoord || !isCoordInsideBounds(endCoord, bounds)) return false;
  }
  return true;
}

export interface AutoRunEvaluation {
  autoRun: boolean;
  hint: string | null;
}

/**
 * Determines whether exploration should auto-run right after a road box finishes loading,
 * or what actionable guidance the user needs next.
 */
export function evaluatePostBoxLoad(params: {
  fetchOk: boolean;
  graphNodeCount: number;
  startCoord: LatLng | null;
  endCoord: LatLng | null;
  startNodeId: number | null;
  endNodeId: number | null;
  bounds: MapBounds | null;
  fullSweepMode: boolean;
}): AutoRunEvaluation {
  const {
    fetchOk,
    graphNodeCount,
    startCoord,
    endCoord,
    startNodeId,
    endNodeId,
    bounds,
    fullSweepMode,
  } = params;

  if (!fetchOk || graphNodeCount === 0 || !bounds) {
    return { autoRun: false, hint: null };
  }

  const inside = areEndpointsInsideBounds(startCoord, endCoord, bounds, fullSweepMode);
  const snapped =
    startNodeId !== null && (fullSweepMode || endNodeId !== null);

  if (inside && snapped) {
    return { autoRun: true, hint: null };
  }

  if ((startCoord && !isCoordInsideBounds(startCoord, bounds)) || (!fullSweepMode && endCoord && !isCoordInsideBounds(endCoord, bounds))) {
    return {
      autoRun: false,
      hint: 'Box loaded — placed endpoint(s) are outside the highlighted area. Click "Snap endpoints into box" or place points inside.',
    };
  }

  return {
    autoRun: false,
    hint: fullSweepMode
      ? 'Box loaded — place Start inside the highlighted area, then press Run.'
      : 'Box loaded — place Start and End inside the highlighted area, then press Run.',
  };
}

/**
 * Builds a bounding box around two endpoints with generous surrounding road margin
 * so peripheral arterial/bypass detours are not clipped off.
 */
export function computeGenerousCorridorBounds(
  startCoord: LatLng,
  endCoord: LatLng
): MapBounds {
  const rawSouth = Math.min(startCoord.lat, endCoord.lat);
  const rawNorth = Math.max(startCoord.lat, endCoord.lat);
  const rawWest = Math.min(startCoord.lng, endCoord.lng);
  const rawEast = Math.max(startCoord.lng, endCoord.lng);

  const padLat = Math.max(0.0055, (rawNorth - rawSouth) * 0.45);
  const padLng = Math.max(0.007, (rawEast - rawWest) * 0.45);
  const spanLat = Math.min(0.28, rawNorth - rawSouth + padLat * 2);
  const spanLng = Math.min(0.38, rawEast - rawWest + padLng * 2);
  const midLat = (rawSouth + rawNorth) / 2;
  const midLng = (rawWest + rawEast) / 2;

  return {
    south: Math.max(-85, midLat - spanLat / 2),
    north: Math.min(85, midLat + spanLat / 2),
    west: Math.max(-180, midLng - spanLng / 2),
    east: Math.min(180, midLng + spanLng / 2),
  };
}

/**
 * Enlarges a bounding box symmetrically around its midpoint while respecting Overpass size caps.
 */
export function computeEnlargedBounds(
  bounds: MapBounds,
  factor: number = 1.45
): MapBounds {
  const midLat = (bounds.south + bounds.north) / 2;
  const midLng = (bounds.west + bounds.east) / 2;
  const halfLat = Math.min(0.145, Math.max(0.006, ((bounds.north - bounds.south) / 2) * factor));
  const halfLng = Math.min(0.195, Math.max(0.008, ((bounds.east - bounds.west) / 2) * factor));

  return {
    south: Math.max(-85, midLat - halfLat),
    north: Math.min(85, midLat + halfLat),
    west: Math.max(-180, midLng - halfLng),
    east: Math.min(180, midLng + halfLng),
  };
}

/**
 * Detects whether a found route grazes the clipped perimeter of the loaded graph box
 * (indicating a potentially shorter/faster road detour lies just outside the dashed box).
 */
export function doesRouteTouchGraphBoundary(
  graph: RoadGraph,
  bounds: MapBounds | null,
  run: GraphRun
): boolean {
  if (!bounds || !run.found || (run.pathNodes.length < 2 && run.pathEdges.length === 0)) return false;
  const latSpan = bounds.north - bounds.south;
  const lngSpan = bounds.east - bounds.west;
  if (latSpan <= 0 || lngSpan <= 0) return false;

  const latMargin = Math.min(0.001, latSpan * 0.04);
  const lngMargin = Math.min(0.0012, lngSpan * 0.04);

  const isNearBoundary = (lat: number, lng: number): boolean =>
    lat <= bounds.south + latMargin ||
    lat >= bounds.north - latMargin ||
    lng <= bounds.west + lngMargin ||
    lng >= bounds.east - lngMargin;

  // Check intermediate route nodes (excluding placed Start/End which user may intentionally put near edge)
  for (let i = 1; i < run.pathNodes.length - 1; i++) {
    const nid = run.pathNodes[i];
    if (nid < 0 || nid >= graph.nodeCount) continue;
    if (isNearBoundary(graph.nodeLats[nid], graph.nodeLngs[nid])) {
      return true;
    }
  }

  // Also check intermediate curved road geometry points along path edges
  for (let i = 0; i < run.pathEdges.length; i++) {
    const eid = run.pathEdges[i];
    const geom = graph.edgeGeometries[eid];
    if (!geom || geom.length <= 2) continue;
    for (let p = 1; p < geom.length - 1; p++) {
      if (isNearBoundary(geom[p][0], geom[p][1])) {
        return true;
      }
    }
  }

  return false;
}
