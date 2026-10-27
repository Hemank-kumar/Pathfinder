import { MapBounds, LatLng } from '@/store/useSimStore';

const EARTH_RADIUS_METERS = 6371000;

/**
 * Calculates Great Circle distance between two coordinates in meters using the Haversine formula.
 */
export function haversineDistanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_METERS * c;
}

/**
 * Computes bounding box width and height in meters.
 */
export function computeBBoxDimensionsMeters(bounds: MapBounds): {
  widthMeters: number;
  heightMeters: number;
  areaKm2: number;
} {
  const midLat = (bounds.south + bounds.north) / 2;
  const widthMeters = haversineDistanceMeters(
    midLat,
    bounds.west,
    midLat,
    bounds.east
  );
  const heightMeters = haversineDistanceMeters(
    bounds.south,
    (bounds.west + bounds.east) / 2,
    bounds.north,
    (bounds.west + bounds.east) / 2
  );

  const areaKm2 = (widthMeters / 1000) * (heightMeters / 1000);
  return { widthMeters, heightMeters, areaKm2 };
}

/**
 * Clamps or creates a bounding box centered at a coordinate with a given radius in meters.
 */
export function createBBoxFromCenter(
  center: LatLng,
  radiusMeters: number = 1000
): MapBounds {
  const latDelta = (radiusMeters / EARTH_RADIUS_METERS) * (180 / Math.PI);
  const lngDelta =
    (radiusMeters / (EARTH_RADIUS_METERS * Math.cos((center.lat * Math.PI) / 180))) *
    (180 / Math.PI);

  return {
    south: center.lat - latDelta,
    north: center.lat + latDelta,
    west: center.lng - lngDelta,
    east: center.lng + lngDelta,
  };
}
