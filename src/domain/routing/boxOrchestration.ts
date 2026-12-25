import { LatLng, MapBounds } from '@/domain/types';
import { computeBBoxDimensionsMeters } from '@/lib/data/geo';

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
