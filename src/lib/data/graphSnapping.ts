import { TravelProfile } from '@/domain/types';
import {
  EDGE_FLAG_BRIDGE,
  EDGE_FLAG_CYCLING,
  EDGE_FLAG_DRIVING,
  EDGE_FLAG_ONEWAY,
  EDGE_FLAG_ROUNDABOUT,
  EDGE_FLAG_TUNNEL,
  EDGE_FLAG_WALKING,
  RoadGraph,
  getEdgeHighwayType,
  isEdgeAllowedForProfile,
} from './buildGraph';
import { haversineDistanceMeters } from './geo';

export interface SnapResult {
  nodeId: number;
  lat: number;
  lng: number;
  distanceMeters: number;
  isFar: boolean; // true if distance > 150m
  componentId?: number;
  osmNodeId?: number;
  nearestEdgeId?: number;
}

export interface EdgeSnapResult {
  edgeId: number;
  nodeId: number; // closer endpoint node ID for graph routing
  snappedLat: number;
  snappedLng: number;
  distanceMeters: number;
  isFar: boolean;
  fractionAlongEdge: number;
  componentId: number;
}

export interface NodeInspection {
  nodeId: number;
  osmNodeId: number;
  lat: number;
  lng: number;
  componentId: number;
  componentSize: number;
  outDegree: number;
  inDegree: number;
  outgoingEdgeIds: number[];
}

export interface EdgeInspection {
  edgeId: number;
  wayId: number;
  fromNodeId: number;
  toNodeId: number;
  highwayType: string;
  name?: string;
  lengthMeters: number;
  speedKmh: number;
  oneway: boolean;
  roundabout: boolean;
  bridge: boolean;
  tunnel: boolean;
  allowDriving: boolean;
  allowCycling: boolean;
  allowWalking: boolean;
}

export function inspectNode(graph: RoadGraph, nodeId: number): NodeInspection | null {
  if (!graph || nodeId < 0 || nodeId >= graph.nodeCount) return null;
  const outStart = graph.offsets[nodeId];
  const outEnd = graph.offsets[nodeId + 1];
  const outgoingEdgeIds: number[] = [];
  for (let i = outStart; i < outEnd; i++) {
    outgoingEdgeIds.push(graph.edgeIds[i]);
  }
  const inDegree =
    graph.revOffsets && graph.revOffsets.length === graph.nodeCount + 1
      ? graph.revOffsets[nodeId + 1] - graph.revOffsets[nodeId]
      : 0;
  const componentId =
    graph.componentIds && graph.componentIds.length === graph.nodeCount
      ? graph.componentIds[nodeId]
      : 0;
  const componentSize =
    graph.componentSizes && componentId < graph.componentSizes.length
      ? graph.componentSizes[componentId]
      : graph.nodeCount;

  return {
    nodeId,
    osmNodeId:
      graph.osmNodeIds && graph.osmNodeIds.length === graph.nodeCount
        ? graph.osmNodeIds[nodeId]
        : -1,
    lat: graph.nodeLats[nodeId],
    lng: graph.nodeLngs[nodeId],
    componentId,
    componentSize,
    outDegree: outEnd - outStart,
    inDegree,
    outgoingEdgeIds,
  };
}

export function inspectEdge(graph: RoadGraph, edgeId: number): EdgeInspection | null {
  if (!graph || edgeId < 0 || edgeId >= graph.edgeCount) return null;
  const flags = graph.edgeFlags ? graph.edgeFlags[edgeId] : EDGE_FLAG_DRIVING;
  return {
    edgeId,
    wayId: graph.edgeWayIds ? graph.edgeWayIds[edgeId] : -1,
    fromNodeId: graph.edgeFrom[edgeId],
    toNodeId: graph.edgeTo[edgeId],
    highwayType: getEdgeHighwayType(graph, edgeId),
    name: graph.edgeNames?.[edgeId],
    lengthMeters: graph.edgeLengths[edgeId],
    speedKmh: Math.round(graph.edgeSpeeds[edgeId] * 3.6),
    oneway: (flags & EDGE_FLAG_ONEWAY) !== 0,
    roundabout: (flags & EDGE_FLAG_ROUNDABOUT) !== 0,
    bridge: (flags & EDGE_FLAG_BRIDGE) !== 0,
    tunnel: (flags & EDGE_FLAG_TUNNEL) !== 0,
    allowDriving: (flags & EDGE_FLAG_DRIVING) !== 0,
    allowCycling: (flags & EDGE_FLAG_CYCLING) !== 0,
    allowWalking: (flags & EDGE_FLAG_WALKING) !== 0,
  };
}

export class SpatialIndex {
  private cellSizeLat: number;
  private cellSizeLng: number;
  private targetCellMeters: number;
  private minLat: number;
  private minLng: number;
  private numCols: number;
  private numRows: number;
  private buckets: number[][][]; // [row][col] -> nodeIds
  private edgeBuckets: number[][][]; // [row][col] -> edgeIds
  private graph: RoadGraph;

  constructor(graph: RoadGraph, targetCellMeters: number = 100) {
    this.graph = graph;
    this.targetCellMeters = Math.max(10, targetCellMeters);
    const { south, west, north, east } = graph.bounds;

    this.minLat = south;
    this.minLng = west;

    const metersPerDegreeLat = 111000;
    const midLatRad = ((south + north) / 2) * (Math.PI / 180);
    const metersPerDegreeLng = 111000 * Math.max(0.1, Math.cos(midLatRad));

    this.cellSizeLat = Math.max(0.0001, this.targetCellMeters / metersPerDegreeLat);
    this.cellSizeLng = Math.max(0.0001, this.targetCellMeters / metersPerDegreeLng);

    const latSpan = Math.max(0.0001, north - south);
    const lngSpan = Math.max(0.0001, east - west);

    this.numRows = Math.max(1, Math.min(256, Math.ceil(latSpan / this.cellSizeLat)));
    this.numCols = Math.max(1, Math.min(256, Math.ceil(lngSpan / this.cellSizeLng)));

    // Recompute cellSize if grid was clamped at 256
    this.cellSizeLat = Math.max(this.cellSizeLat, latSpan / this.numRows);
    this.cellSizeLng = Math.max(this.cellSizeLng, lngSpan / this.numCols);

    this.buckets = Array.from({ length: this.numRows }, () =>
      Array.from({ length: this.numCols }, () => [])
    );
    this.edgeBuckets = Array.from({ length: this.numRows }, () =>
      Array.from({ length: this.numCols }, () => [])
    );

    // Populate node buckets
    for (let i = 0; i < graph.nodeCount; i++) {
      const lat = graph.nodeLats[i];
      const lng = graph.nodeLngs[i];
      const r = this.clampRow(Math.floor((lat - this.minLat) / this.cellSizeLat));
      const c = this.clampCol(Math.floor((lng - this.minLng) / this.cellSizeLng));
      this.buckets[r][c].push(i);
    }

    // Populate edge bounding-box buckets
    for (let e = 0; e < graph.edgeCount; e++) {
      const geom = graph.edgeGeometries[e];
      let eMinLat = Infinity;
      let eMaxLat = -Infinity;
      let eMinLng = Infinity;
      let eMaxLng = -Infinity;

      if (geom && geom.length >= 2) {
        for (let p = 0; p < geom.length; p++) {
          const [lat, lng] = geom[p];
          if (lat < eMinLat) eMinLat = lat;
          if (lat > eMaxLat) eMaxLat = lat;
          if (lng < eMinLng) eMinLng = lng;
          if (lng > eMaxLng) eMaxLng = lng;
        }
      } else {
        const u = graph.edgeFrom[e];
        const v = graph.edgeTo[e];
        eMinLat = Math.min(graph.nodeLats[u], graph.nodeLats[v]);
        eMaxLat = Math.max(graph.nodeLats[u], graph.nodeLats[v]);
        eMinLng = Math.min(graph.nodeLngs[u], graph.nodeLngs[v]);
        eMaxLng = Math.max(graph.nodeLngs[u], graph.nodeLngs[v]);
      }

      const r0 = this.clampRow(Math.floor((eMinLat - this.minLat) / this.cellSizeLat));
      const r1 = this.clampRow(Math.floor((eMaxLat - this.minLat) / this.cellSizeLat));
      const c0 = this.clampCol(Math.floor((eMinLng - this.minLng) / this.cellSizeLng));
      const c1 = this.clampCol(Math.floor((eMaxLng - this.minLng) / this.cellSizeLng));

      for (let r = r0; r <= r1; r++) {
        for (let c = c0; c <= c1; c++) {
          this.edgeBuckets[r][c].push(e);
        }
      }
    }
  }

  private clampRow(r: number): number {
    return Math.max(0, Math.min(this.numRows - 1, r));
  }

  private clampCol(c: number): number {
    return Math.max(0, Math.min(this.numCols - 1, c));
  }

  private isNodeAllowedForProfile(nodeId: number, profile?: TravelProfile): boolean {
    if (!profile || !this.graph.edgeFlags || this.graph.edgeFlags.length !== this.graph.edgeCount) {
      return true;
    }
    for (let i = this.graph.offsets[nodeId]; i < this.graph.offsets[nodeId + 1]; i++) {
      const eid = this.graph.edgeIds[i];
      if (isEdgeAllowedForProfile(this.graph.edgeFlags[eid], profile)) return true;
    }
    if (profile === 'walking' && this.graph.revOffsets) {
      for (let i = this.graph.revOffsets[nodeId]; i < this.graph.revOffsets[nodeId + 1]; i++) {
        const eid = this.graph.revEdgeIds[i];
        if (isEdgeAllowedForProfile(this.graph.edgeFlags[eid], 'walking')) return true;
      }
    }
    return false;
  }

  /**
   * Snaps a given lat/lng coordinate to the nearest graph node (intersection).
   */
  public snap(lat: number, lng: number, profile?: TravelProfile): SnapResult | null {
    if (this.graph.nodeCount === 0) return null;

    const r = Math.floor((lat - this.minLat) / this.cellSizeLat);
    const c = Math.floor((lng - this.minLng) / this.cellSizeLng);

    let bestNodeId = -1;
    let bestDist = Infinity;

    const maxSearchRadius = Math.max(this.numRows, this.numCols);
    // Conservative metric lower bound per ring step
    const minRingMeters = this.targetCellMeters * 0.85;

    for (let radius = 0; radius <= maxSearchRadius; radius++) {
      const rMin = Math.max(0, r - radius);
      const rMax = Math.min(this.numRows - 1, r + radius);
      const cMin = Math.max(0, c - radius);
      const cMax = Math.min(this.numCols - 1, c + radius);

      for (let row = rMin; row <= rMax; row++) {
        for (let col = cMin; col <= cMax; col++) {
          if (radius > 0 && row !== rMin && row !== rMax && col !== cMin && col !== cMax) {
            continue;
          }

          const cellNodes = this.buckets[row][col];
          for (let i = 0; i < cellNodes.length; i++) {
            const nodeId = cellNodes[i];
            if (!this.isNodeAllowedForProfile(nodeId, profile)) continue;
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

      if (bestNodeId !== -1 && radius > 0 && (radius - 1) * minRingMeters > bestDist) {
        break;
      }
    }

    if (bestNodeId === -1) {
      for (let i = 0; i < this.graph.nodeCount; i++) {
        if (profile && !this.isNodeAllowedForProfile(i, profile)) continue;
        const dist = haversineDistanceMeters(lat, lng, this.graph.nodeLats[i], this.graph.nodeLngs[i]);
        if (dist < bestDist) {
          bestDist = dist;
          bestNodeId = i;
        }
      }
    }

    if (bestNodeId === -1 && profile) {
      return this.snap(lat, lng);
    }

    if (bestNodeId === -1) return null;

    const edgeSnap = this.snapToEdge(lat, lng, profile);

    return {
      nodeId: bestNodeId,
      lat: this.graph.nodeLats[bestNodeId],
      lng: this.graph.nodeLngs[bestNodeId],
      distanceMeters: bestDist,
      isFar: bestDist > 150,
      componentId:
        this.graph.componentIds && this.graph.componentIds.length === this.graph.nodeCount
          ? this.graph.componentIds[bestNodeId]
          : 0,
      osmNodeId:
        this.graph.osmNodeIds && this.graph.osmNodeIds.length === this.graph.nodeCount
          ? this.graph.osmNodeIds[bestNodeId]
          : undefined,
      nearestEdgeId: edgeSnap?.edgeId,
    };
  }

  /**
   * Projects a coordinate onto the closest road edge polyline segment.
   */
  public snapToEdge(
    lat: number,
    lng: number,
    profile?: TravelProfile
  ): EdgeSnapResult | null {
    if (this.graph.edgeCount === 0) return null;

    const r = this.clampRow(Math.floor((lat - this.minLat) / this.cellSizeLat));
    const c = this.clampCol(Math.floor((lng - this.minLng) / this.cellSizeLng));

    const maxSearchRadius = Math.max(this.numRows, this.numCols);
    const cosLat = Math.max(0.1, Math.cos((lat * Math.PI) / 180));
    const metersPerDegLat = 111320;
    const metersPerDegLng = 111320 * cosLat;

    const seenEdges = new Set<number>();
    let bestEdgeId = -1;
    let bestDist = Infinity;
    let bestLat = lat;
    let bestLng = lng;
    let bestFraction = 0;

    const testEdge = (edgeId: number) => {
      if (seenEdges.has(edgeId)) return;
      seenEdges.add(edgeId);

      if (
        profile &&
        this.graph.edgeFlags &&
        this.graph.edgeFlags.length === this.graph.edgeCount &&
        !isEdgeAllowedForProfile(this.graph.edgeFlags[edgeId], profile)
      ) {
        return;
      }

      // When multiple roads sit equidistantly near a click (e.g., an isolated 2-node footpath vs
      // the main connected road network), bias slightly against tiny (<4-node) disconnected fragments.
      let componentPenaltyMeters = 0;
      if (
        this.graph.componentIds &&
        this.graph.componentSizes &&
        this.graph.componentCount > 1
      ) {
        const fromNode = this.graph.edgeFrom[edgeId];
        const compId = this.graph.componentIds[fromNode];
        const compSize = this.graph.componentSizes[compId] ?? this.graph.nodeCount;
        const largestSize =
          this.graph.componentSizes[this.graph.largestComponentId] ?? this.graph.nodeCount;
        if (compSize < 4 && largestSize >= 8) {
          componentPenaltyMeters = 35;
        }
      }

      const geom = this.graph.edgeGeometries[edgeId];
      if (!geom || geom.length < 2) return;

      for (let i = 0; i < geom.length - 1; i++) {
        const [aLat, aLng] = geom[i];
        const [bLat, bLng] = geom[i + 1];

        const ax = (aLng - lng) * metersPerDegLng;
        const ay = (aLat - lat) * metersPerDegLat;
        const bx = (bLng - lng) * metersPerDegLng;
        const by = (bLat - lat) * metersPerDegLat;

        const dx = bx - ax;
        const dy = by - ay;
        const lenSq = dx * dx + dy * dy;

        let t = 0;
        if (lenSq > 0) {
          t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lenSq));
        }

        const projX = ax + t * dx;
        const projY = ay + t * dy;
        const dist = Math.hypot(projX, projY);
        const effectiveScore = dist + componentPenaltyMeters;

        if (effectiveScore < bestDist) {
          bestDist = effectiveScore;
          bestEdgeId = edgeId;
          bestLat = aLat + t * (bLat - aLat);
          bestLng = aLng + t * (bLng - aLng);
          bestFraction = (i + t) / (geom.length - 1);
        }
      }
    };

    const minRingMeters = this.targetCellMeters * 0.85;
    for (let radius = 0; radius <= maxSearchRadius; radius++) {
      const rMin = Math.max(0, r - radius);
      const rMax = Math.min(this.numRows - 1, r + radius);
      const cMin = Math.max(0, c - radius);
      const cMax = Math.min(this.numCols - 1, c + radius);

      for (let row = rMin; row <= rMax; row++) {
        for (let col = cMin; col <= cMax; col++) {
          if (radius > 0 && row !== rMin && row !== rMax && col !== cMin && col !== cMax) {
            continue;
          }
          const edges = this.edgeBuckets[row][col];
          for (let i = 0; i < edges.length; i++) {
            testEdge(edges[i]);
          }
        }
      }

      if (bestEdgeId !== -1 && radius > 0 && (radius - 1) * minRingMeters > bestDist) {
        break;
      }
    }

    if (bestEdgeId === -1) {
      for (let e = 0; e < this.graph.edgeCount; e++) {
        testEdge(e);
      }
    }

    if (bestEdgeId === -1) return null;

    const fromNode = this.graph.edgeFrom[bestEdgeId];
    const toNode = this.graph.edgeTo[bestEdgeId];
    const distToFrom = haversineDistanceMeters(
      bestLat,
      bestLng,
      this.graph.nodeLats[fromNode],
      this.graph.nodeLngs[fromNode]
    );
    const distToTo = haversineDistanceMeters(
      bestLat,
      bestLng,
      this.graph.nodeLats[toNode],
      this.graph.nodeLngs[toNode]
    );
    const closerNodeId = distToFrom <= distToTo ? fromNode : toNode;

    const exactDistanceMeters = haversineDistanceMeters(lat, lng, bestLat, bestLng);
    return {
      edgeId: bestEdgeId,
      nodeId: closerNodeId,
      snappedLat: bestLat,
      snappedLng: bestLng,
      distanceMeters: exactDistanceMeters,
      isFar: exactDistanceMeters > 150,
      fractionAlongEdge: bestFraction,
      componentId:
        this.graph.componentIds && this.graph.componentIds.length === this.graph.nodeCount
          ? this.graph.componentIds[closerNodeId]
          : 0,
    };
  }
}
