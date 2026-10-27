import { RoadGraph } from './buildGraph';
import { haversineDistanceMeters } from './geo';

export interface SnapResult {
  nodeId: number;
  lat: number;
  lng: number;
  distanceMeters: number;
  isFar: boolean; // true if distance > 150m
}

export class SpatialIndex {
  private cellSizeLat: number;
  private cellSizeLng: number;
  private minLat: number;
  private minLng: number;
  private numCols: number;
  private numRows: number;
  private buckets: number[][][]; // [row][col] -> array of nodeIds
  private graph: RoadGraph;

  constructor(graph: RoadGraph, targetCellMeters: number = 100) {
    this.graph = graph;
    const { south, west, north, east } = graph.bounds;

    this.minLat = south;
    this.minLng = west;

    // Convert target meters to rough lat/lng degrees
    // 1 deg lat ~= 111,000 m
    const metersPerDegreeLat = 111000;
    const midLatRad = ((south + north) / 2) * (Math.PI / 180);
    const metersPerDegreeLng = 111000 * Math.cos(midLatRad);

    this.cellSizeLat = Math.max(0.0001, targetCellMeters / metersPerDegreeLat);
    this.cellSizeLng = Math.max(0.0001, targetCellMeters / Math.max(1000, metersPerDegreeLng));

    const latSpan = Math.max(0.0001, north - south);
    const lngSpan = Math.max(0.0001, east - west);

    this.numRows = Math.max(1, Math.ceil(latSpan / this.cellSizeLat));
    this.numCols = Math.max(1, Math.ceil(lngSpan / this.cellSizeLng));

    this.buckets = Array.from({ length: this.numRows }, () =>
      Array.from({ length: this.numCols }, () => [])
    );

    // Populate buckets
    for (let i = 0; i < graph.nodeCount; i++) {
      const lat = graph.nodeLats[i];
      const lng = graph.nodeLngs[i];
      const r = Math.max(0, Math.min(this.numRows - 1, Math.floor((lat - this.minLat) / this.cellSizeLat)));
      const c = Math.max(0, Math.min(this.numCols - 1, Math.floor((lng - this.minLng) / this.cellSizeLng)));
      this.buckets[r][c].push(i);
    }
  }

  /**
   * Snaps a given lat/lng coordinate to the nearest graph node.
   */
  public snap(lat: number, lng: number): SnapResult | null {
    if (this.graph.nodeCount === 0) return null;

    const r = Math.floor((lat - this.minLat) / this.cellSizeLat);
    const c = Math.floor((lng - this.minLng) / this.cellSizeLng);

    let bestNodeId = -1;
    let bestDist = Infinity;

    // Search cells in concentric squares around (r, c)
    const maxSearchRadius = Math.max(this.numRows, this.numCols);

    for (let radius = 0; radius <= maxSearchRadius; radius++) {
      const rMin = Math.max(0, r - radius);
      const rMax = Math.min(this.numRows - 1, r + radius);
      const cMin = Math.max(0, c - radius);
      const cMax = Math.min(this.numCols - 1, c + radius);

      for (let row = rMin; row <= rMax; row++) {
        for (let col = cMin; col <= cMax; col++) {
          // Only inspect border of the square ring if radius > 0
          if (radius > 0 && row !== rMin && row !== rMax && col !== cMin && col !== cMax) {
            continue;
          }

          const cellNodes = this.buckets[row][col];
          if (cellNodes.length > 0) {
            for (const nodeId of cellNodes) {
              const nodeLat = this.graph.nodeLats[nodeId];
              const nodeLng = this.graph.nodeLngs[nodeId];
              const dist = haversineDistanceMeters(lat, lng, nodeLat, nodeLng);
              if (dist < bestDist) {
                bestDist = dist;
                bestNodeId = nodeId;
              }
            }
          }
        }
      }

      // If we found candidates and the ring radius covers beyond the best distance found, we can stop
      if (bestNodeId !== -1 && radius * 100 > bestDist) {
        break;
      }

      // If we checked the immediate area and found something reasonably close, break early
      if (bestNodeId !== -1 && bestDist < 150 && radius >= 2) {
        break;
      }
    }

    if (bestNodeId === -1) {
      // Fallback: brute-force scan if out-of-bounds
      for (let i = 0; i < this.graph.nodeCount; i++) {
        const dist = haversineDistanceMeters(lat, lng, this.graph.nodeLats[i], this.graph.nodeLngs[i]);
        if (dist < bestDist) {
          bestDist = dist;
          bestNodeId = i;
        }
      }
    }

    if (bestNodeId === -1) return null;

    return {
      nodeId: bestNodeId,
      lat: this.graph.nodeLats[bestNodeId],
      lng: this.graph.nodeLngs[bestNodeId],
      distanceMeters: bestDist,
      isFar: bestDist > 150,
    };
  }
}
