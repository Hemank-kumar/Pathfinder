import { RawTurnRestriction, RoadWay, TravelProfile, TurnRestrictionKind } from '@/domain/types';
import { haversineDistanceMeters } from './geo';

export const EDGE_FLAG_ONEWAY = 1 << 0;
export const EDGE_FLAG_ROUNDABOUT = 1 << 1;
export const EDGE_FLAG_BRIDGE = 1 << 2;
export const EDGE_FLAG_TUNNEL = 1 << 3;
export const EDGE_FLAG_DRIVING = 1 << 4;
export const EDGE_FLAG_CYCLING = 1 << 5;
export const EDGE_FLAG_WALKING = 1 << 6;

export const HIGHWAY_TYPES = [
  'motorway',
  'motorway_link',
  'trunk',
  'trunk_link',
  'primary',
  'primary_link',
  'secondary',
  'secondary_link',
  'tertiary',
  'tertiary_link',
  'unclassified',
  'residential',
  'living_street',
  'service',
  'pedestrian',
  'footway',
  'path',
  'cycleway',
  'steps',
  'track',
  'other',
] as const;

const HIGHWAY_CODE_MAP = new Map<string, number>(
  HIGHWAY_TYPES.map((t, idx) => [t, idx])
);

export interface ResolvedTurnRestriction {
  fromEdgeId: number;
  viaNodeId: number;
  toEdgeId: number;
  kind: TurnRestrictionKind;
}

export interface RoadGraph {
  nodeCount: number;
  edgeCount: number;
  // Node coordinates & identity (indexed by node id 0..nodeCount-1)
  nodeLats: Float64Array;
  nodeLngs: Float64Array;
  osmNodeIds: Float64Array;
  componentIds: Int32Array;
  componentCount: number;
  componentSizes: Int32Array;
  largestComponentId: number;

  // Forward CSR Adjacency
  offsets: Int32Array; // length = nodeCount + 1
  targets: Int32Array; // length = total directed edges
  edgeIds: Int32Array; // length = total directed edges
  lengths: Float32Array; // length = total directed edges (meters)
  speeds: Float32Array; // length = total directed edges (m/s)

  // Reverse CSR Adjacency (supports bidirectional search & walking contraflow)
  revOffsets: Int32Array; // length = nodeCount + 1
  revSources: Int32Array; // length = total directed edges
  revEdgeIds: Int32Array; // length = total directed edges

  // Edge lookup (indexed by edgeId 0..edgeCount-1)
  edgeFrom: Int32Array;
  edgeTo: Int32Array;
  edgeLengths: Float32Array;
  edgeSpeeds: Float32Array;
  edgeWayIds: Float64Array;
  edgeHighwayCodes: Uint8Array;
  edgeFlags: Uint8Array;
  edgeNames: (string | undefined)[];
  edgeGeometries: [number, number][][]; // [lat, lng][] polyline points
  edgeGeometryOffsets: Int32Array; // length = edgeCount + 1 (flat packed coords index / 2)
  edgeGeometryCoords: Float64Array; // [lat0, lng0, lat1, lng1, ...]

  // Turn restrictions
  turnRestrictions: ResolvedTurnRestriction[];
  prohibitedTurns: Map<number, Set<number>>; // fromEdgeId -> Set<toEdgeId>

  maxSpeed: number; // maximum speed in m/s across graph
  bounds: { south: number; west: number; north: number; east: number };
}

export const DEFAULT_SPEEDS_KMH: Record<string, number> = {
  motorway: 110,
  motorway_link: 60,
  trunk: 90,
  trunk_link: 50,
  primary: 60,
  primary_link: 40,
  secondary: 50,
  secondary_link: 35,
  tertiary: 40,
  tertiary_link: 30,
  unclassified: 30,
  residential: 30,
  living_street: 15,
  service: 20,
  pedestrian: 5,
  footway: 5,
  path: 8,
  cycleway: 18,
  steps: 3,
  track: 15,
};

const DEFAULT_SPEED_KMH = 30;
const WALKING_SPEED_MS = (5 * 1000) / 3600;
const STEPS_WALKING_SPEED_MS = (3 * 1000) / 3600;
const CYCLING_MAX_SPEED_MS = (22 * 1000) / 3600;
const CYCLING_DEFAULT_SPEED_MS = (16 * 1000) / 3600;

export function getRoadSpeedMs(highwayType: string, maxspeedTag?: number): number {
  if (typeof maxspeedTag === 'number' && maxspeedTag > 0) {
    return (maxspeedTag * 1000) / 3600;
  }
  const kmh = DEFAULT_SPEEDS_KMH[highwayType] ?? DEFAULT_SPEED_KMH;
  return (kmh * 1000) / 3600;
}

export function getProfileSpeedMs(
  highwayType: string,
  baseSpeedMs: number,
  profile: TravelProfile
): number {
  if (profile === 'walking') {
    return highwayType === 'steps' ? STEPS_WALKING_SPEED_MS : WALKING_SPEED_MS;
  }
  if (profile === 'cycling') {
    if (highwayType === 'cycleway') return CYCLING_MAX_SPEED_MS;
    if (highwayType === 'footway' || highwayType === 'pedestrian') {
      return (10 * 1000) / 3600;
    }
    return Math.min(baseSpeedMs, CYCLING_DEFAULT_SPEED_MS);
  }
  return baseSpeedMs;
}

export function getProfileMaxSpeedMs(graph: RoadGraph, profile: TravelProfile): number {
  if (profile === 'walking') return WALKING_SPEED_MS;
  if (profile === 'cycling') return CYCLING_MAX_SPEED_MS;
  return Math.max(0.1, graph.maxSpeed);
}

export function isEdgeAllowedForProfile(
  edgeFlags: number,
  profile: TravelProfile
): boolean {
  if (profile === 'driving') return (edgeFlags & EDGE_FLAG_DRIVING) !== 0;
  if (profile === 'cycling') return (edgeFlags & EDGE_FLAG_CYCLING) !== 0;
  return (edgeFlags & EDGE_FLAG_WALKING) !== 0;
}

export function getEdgeHighwayType(graph: RoadGraph, edgeId: number): string {
  const code = graph.edgeHighwayCodes[edgeId] ?? HIGHWAY_TYPES.length - 1;
  return HIGHWAY_TYPES[code] ?? 'other';
}

export function getEdgeSpeedForProfile(
  graph: RoadGraph,
  edgeId: number,
  profile: TravelProfile
): number {
  const base = graph.edgeSpeeds[edgeId];
  const hwType = getEdgeHighwayType(graph, edgeId);
  return getProfileSpeedMs(hwType, base, profile);
}

export function areNodesReachableUndirected(
  graph: RoadGraph,
  u: number,
  v: number
): boolean {
  if (u < 0 || u >= graph.nodeCount || v < 0 || v >= graph.nodeCount) {
    return false;
  }
  return graph.componentIds[u] === graph.componentIds[v];
}

function computeAccessFlags(road: RoadWay): number {
  const hw = road.type;
  const globalDeny = road.access === 'no' || road.access === 'private';

  const nonMotorized = new Set([
    'pedestrian',
    'footway',
    'path',
    'cycleway',
    'steps',
    'bridleway',
    'corridor',
  ]);
  const noBike = new Set(['motorway', 'motorway_link', 'trunk', 'trunk_link', 'steps']);
  const noWalk = new Set(['motorway', 'motorway_link', 'trunk', 'trunk_link']);

  let allowDriving =
    !globalDeny &&
    !nonMotorized.has(hw) &&
    road.motorVehicle !== 'no' &&
    road.motorVehicle !== 'private';
  if (road.motorVehicle === 'yes' || road.motorVehicle === 'designated') {
    allowDriving = true;
  }

  let allowCycling =
    !globalDeny &&
    !noBike.has(hw) &&
    road.bicycle !== 'no' &&
    road.bicycle !== 'private';
  if (road.bicycle === 'yes' || road.bicycle === 'designated') {
    allowCycling = true;
  }

  let allowWalking =
    !globalDeny &&
    !noWalk.has(hw) &&
    road.foot !== 'no' &&
    road.foot !== 'private';
  if (road.foot === 'yes' || road.foot === 'designated') {
    allowWalking = true;
  }

  let flags = 0;
  if (road.oneway === 'yes' || road.oneway === '1' || road.oneway === 'true' || road.oneway === '-1' || road.oneway === 'reverse' || road.junction === 'roundabout' || road.junction === 'circular' || (road.type === 'motorway' && road.oneway !== 'no')) {
    flags |= EDGE_FLAG_ONEWAY;
  }
  if (road.junction === 'roundabout' || road.junction === 'circular') {
    flags |= EDGE_FLAG_ROUNDABOUT;
  }
  if (road.bridge) flags |= EDGE_FLAG_BRIDGE;
  if (road.tunnel) flags |= EDGE_FLAG_TUNNEL;
  if (allowDriving) flags |= EDGE_FLAG_DRIVING;
  if (allowCycling) flags |= EDGE_FLAG_CYCLING;
  if (allowWalking) flags |= EDGE_FLAG_WALKING;
  return flags;
}

interface RawEdge {
  fromNodeKey: string;
  toNodeKey: string;
  fromCoord: [number, number];
  toCoord: [number, number];
  geometry: [number, number][];
  length: number;
  speed: number;
  wayId: number;
  highwayCode: number;
  flags: number;
  name?: string;
}

/**
 * Builds a topological road graph (forward + reverse CSR) from raw road ways.
 * 1. Identifies intersections using original OSM node IDs where available.
 * 2. Extracts road segments with curved intermediate geometry & access/highway metadata.
 * 3. Preserves all connected components and computes componentIds/componentSizes.
 * 4. Resolves OSM turn restrictions onto directed edge pairs.
 */
export function buildRoadGraph(
  roads: RoadWay[],
  rawRestrictions: RawTurnRestriction[] = []
): RoadGraph {
  if (!roads || roads.length === 0) {
    return createEmptyGraph();
  }

  const nodeOccurrences = new Map<string, number>();
  const isTerminal = new Set<string>();
  const coordMap = new Map<string, [number, number]>();
  const osmIdMap = new Map<string, number>();
  let syntheticIdCounter = -1;

  const getNodeKey = (road: RoadWay, idx: number): string => {
    if (road.nodeIds && road.nodeIds[idx] !== undefined) {
      return `osm_${road.nodeIds[idx]}`;
    }
    const [lat, lng] = road.points[idx];
    return `${lat.toFixed(7)},${lng.toFixed(7)}`;
  };

  for (const road of roads) {
    if (!road.points || road.points.length < 2) continue;
    if (['proposed', 'abandoned', 'construction', 'platform', 'raceway'].includes(road.type)) {
      continue;
    }

    const n = road.points.length;
    for (let i = 0; i < n; i++) {
      const key = getNodeKey(road, i);
      nodeOccurrences.set(key, (nodeOccurrences.get(key) || 0) + 1);
      coordMap.set(key, road.points[i]);
      if (!osmIdMap.has(key)) {
        if (road.nodeIds && road.nodeIds[i] !== undefined) {
          osmIdMap.set(key, road.nodeIds[i]);
        } else {
          osmIdMap.set(key, syntheticIdCounter--);
        }
      }
      if (i === 0 || i === n - 1) {
        isTerminal.add(key);
      }
    }
  }

  const isGraphNode = (key: string): boolean =>
    isTerminal.has(key) || (nodeOccurrences.get(key) ?? 0) >= 2;

  const rawEdges: RawEdge[] = [];

  for (const road of roads) {
    if (!road.points || road.points.length < 2) continue;
    if (['proposed', 'abandoned', 'construction', 'platform', 'raceway'].includes(road.type)) {
      continue;
    }

    const speed = getRoadSpeedMs(road.type, road.maxspeed);
    const flags = computeAccessFlags(road);
    const highwayCode = HIGHWAY_CODE_MAP.get(road.type) ?? HIGHWAY_TYPES.length - 1;

    let isOneWay = false;
    let isReverse = false;

    if (road.oneway === 'yes' || road.oneway === '1' || road.oneway === 'true') {
      isOneWay = true;
    } else if (road.oneway === '-1' || road.oneway === 'reverse') {
      isOneWay = true;
      isReverse = true;
    } else if (road.junction === 'roundabout' || road.junction === 'circular') {
      isOneWay = true;
    } else if (road.type === 'motorway' && road.oneway !== 'no') {
      isOneWay = true;
    }

    let segmentStartIdx = 0;
    const n = road.points.length;

    for (let i = 1; i < n; i++) {
      const key = getNodeKey(road, i);
      if (isGraphNode(key) || i === n - 1) {
        const fromKey = getNodeKey(road, segmentStartIdx);
        const toKey = key;

        const geom: [number, number][] = [];
        let lengthMeters = 0;

        for (let g = segmentStartIdx; g <= i; g++) {
          geom.push(road.points[g]);
          if (g > segmentStartIdx) {
            lengthMeters += haversineDistanceMeters(
              road.points[g - 1][0],
              road.points[g - 1][1],
              road.points[g][0],
              road.points[g][1]
            );
          }
        }

        if (fromKey !== toKey || geom.length > 2) {
          const fromCoord = coordMap.get(fromKey)!;
          const toCoord = coordMap.get(toKey)!;

          if (isReverse) {
            rawEdges.push({
              fromNodeKey: toKey,
              toNodeKey: fromKey,
              fromCoord: toCoord,
              toCoord: fromCoord,
              geometry: [...geom].reverse(),
              length: lengthMeters,
              speed,
              wayId: road.id,
              highwayCode,
              flags,
              name: road.name,
            });
          } else if (isOneWay) {
            rawEdges.push({
              fromNodeKey: fromKey,
              toNodeKey: toKey,
              fromCoord,
              toCoord,
              geometry: geom,
              length: lengthMeters,
              speed,
              wayId: road.id,
              highwayCode,
              flags,
              name: road.name,
            });
          } else {
            rawEdges.push({
              fromNodeKey: fromKey,
              toNodeKey: toKey,
              fromCoord,
              toCoord,
              geometry: geom,
              length: lengthMeters,
              speed,
              wayId: road.id,
              highwayCode,
              flags,
              name: road.name,
            });
            rawEdges.push({
              fromNodeKey: toKey,
              toNodeKey: fromKey,
              fromCoord: toCoord,
              toCoord: fromCoord,
              geometry: [...geom].reverse(),
              length: lengthMeters,
              speed,
              wayId: road.id,
              highwayCode,
              flags,
              name: road.name,
            });
          }
        }

        segmentStartIdx = i;
      }
    }
  }

  if (rawEdges.length === 0) {
    return createEmptyGraph();
  }

  // Collect all active nodes and preserve ALL connected components
  const allNodesSet = new Set<string>();
  for (const edge of rawEdges) {
    allNodesSet.add(edge.fromNodeKey);
    allNodesSet.add(edge.toNodeKey);
  }

  const nodeMap = new Map<string, number>();
  const nodeLatsArr: number[] = [];
  const nodeLngsArr: number[] = [];
  const osmIdsArr: number[] = [];

  let south = Infinity;
  let west = Infinity;
  let north = -Infinity;
  let east = -Infinity;

  let nextNodeId = 0;
  for (const nodeKey of allNodesSet) {
    nodeMap.set(nodeKey, nextNodeId++);
    const coord = coordMap.get(nodeKey)!;
    nodeLatsArr.push(coord[0]);
    nodeLngsArr.push(coord[1]);
    osmIdsArr.push(osmIdMap.get(nodeKey) ?? -1);

    if (coord[0] < south) south = coord[0];
    if (coord[0] > north) north = coord[0];
    if (coord[1] < west) west = coord[1];
    if (coord[1] > east) east = coord[1];
  }

  const nodeCount = nextNodeId;
  const edgeCount = rawEdges.length;

  const nodeLats = new Float64Array(nodeLatsArr);
  const nodeLngs = new Float64Array(nodeLngsArr);
  const osmNodeIds = new Float64Array(osmIdsArr);

  interface MappedEdge {
    edgeId: number;
    from: number;
    to: number;
    length: number;
    speed: number;
    geometry: [number, number][];
    wayId: number;
    highwayCode: number;
    flags: number;
    name?: string;
  }

  const mappedEdges: MappedEdge[] = new Array(edgeCount);
  let maxSpeed = 1;
  let totalGeomCoords = 0;

  for (let i = 0; i < edgeCount; i++) {
    const raw = rawEdges[i];
    const from = nodeMap.get(raw.fromNodeKey)!;
    const to = nodeMap.get(raw.toNodeKey)!;
    if (raw.speed > maxSpeed) maxSpeed = raw.speed;
    totalGeomCoords += raw.geometry.length;

    mappedEdges[i] = {
      edgeId: i,
      from,
      to,
      length: raw.length,
      speed: raw.speed,
      geometry: raw.geometry,
      wayId: raw.wayId,
      highwayCode: raw.highwayCode,
      flags: raw.flags,
      name: raw.name,
    };
  }

  // Sort by `from` ascending for forward CSR
  const forwardSorted = [...mappedEdges].sort((a, b) => a.from - b.from || a.to - b.to);

  const edgeFrom = new Int32Array(edgeCount);
  const edgeTo = new Int32Array(edgeCount);
  const edgeLengths = new Float32Array(edgeCount);
  const edgeSpeeds = new Float32Array(edgeCount);
  const edgeWayIds = new Float64Array(edgeCount);
  const edgeHighwayCodes = new Uint8Array(edgeCount);
  const edgeFlags = new Uint8Array(edgeCount);
  const edgeNames: (string | undefined)[] = new Array(edgeCount);
  const edgeGeometries: [number, number][][] = new Array(edgeCount);
  const edgeGeometryOffsets = new Int32Array(edgeCount + 1);
  const edgeGeometryCoords = new Float64Array(totalGeomCoords * 2);

  const offsets = new Int32Array(nodeCount + 1);
  const targets = new Int32Array(edgeCount);
  const edgeIds = new Int32Array(edgeCount);
  const lengths = new Float32Array(edgeCount);
  const speeds = new Float32Array(edgeCount);

  for (let i = 0; i < edgeCount; i++) {
    offsets[forwardSorted[i].from + 1]++;
  }
  for (let i = 1; i <= nodeCount; i++) {
    offsets[i] += offsets[i - 1];
  }

  for (let i = 0; i < edgeCount; i++) {
    const edge = forwardSorted[i];
    targets[i] = edge.to;
    edgeIds[i] = edge.edgeId;
    lengths[i] = edge.length;
    speeds[i] = edge.speed;

    edgeFrom[edge.edgeId] = edge.from;
    edgeTo[edge.edgeId] = edge.to;
    edgeLengths[edge.edgeId] = edge.length;
    edgeSpeeds[edge.edgeId] = edge.speed;
    edgeWayIds[edge.edgeId] = edge.wayId;
    edgeHighwayCodes[edge.edgeId] = edge.highwayCode;
    edgeFlags[edge.edgeId] = edge.flags;
    edgeNames[edge.edgeId] = edge.name;
    edgeGeometries[edge.edgeId] = edge.geometry;
  }

  // Pack edge geometries into flat typed array
  let coordCursor = 0;
  for (let e = 0; e < edgeCount; e++) {
    edgeGeometryOffsets[e] = coordCursor;
    const geom = edgeGeometries[e];
    for (let p = 0; p < geom.length; p++) {
      edgeGeometryCoords[coordCursor * 2] = geom[p][0];
      edgeGeometryCoords[coordCursor * 2 + 1] = geom[p][1];
      coordCursor++;
    }
  }
  edgeGeometryOffsets[edgeCount] = coordCursor;

  // Build Reverse CSR (sorted by `to` ascending)
  const reverseSorted = [...mappedEdges].sort((a, b) => a.to - b.to || a.from - b.from);
  const revOffsets = new Int32Array(nodeCount + 1);
  const revSources = new Int32Array(edgeCount);
  const revEdgeIds = new Int32Array(edgeCount);

  for (let i = 0; i < edgeCount; i++) {
    revOffsets[reverseSorted[i].to + 1]++;
  }
  for (let i = 1; i <= nodeCount; i++) {
    revOffsets[i] += revOffsets[i - 1];
  }
  for (let i = 0; i < edgeCount; i++) {
    revSources[i] = reverseSorted[i].from;
    revEdgeIds[i] = reverseSorted[i].edgeId;
  }

  // Compute Undirected Connected Components (preserving all components)
  const componentIds = new Int32Array(nodeCount).fill(-1);
  const compSizesList: number[] = [];
  let componentCount = 0;
  let largestComponentId = 0;
  let largestComponentSize = 0;

  const queue = new Int32Array(nodeCount);
  for (let start = 0; start < nodeCount; start++) {
    if (componentIds[start] !== -1) continue;
    const compId = componentCount++;
    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    componentIds[start] = compId;
    let size = 0;

    while (head < tail) {
      const u = queue[head++];
      size++;

      for (let i = offsets[u]; i < offsets[u + 1]; i++) {
        const v = targets[i];
        if (componentIds[v] === -1) {
          componentIds[v] = compId;
          queue[tail++] = v;
        }
      }
      for (let i = revOffsets[u]; i < revOffsets[u + 1]; i++) {
        const v = revSources[i];
        if (componentIds[v] === -1) {
          componentIds[v] = compId;
          queue[tail++] = v;
        }
      }
    }

    compSizesList.push(size);
    if (size > largestComponentSize) {
      largestComponentSize = size;
      largestComponentId = compId;
    }
  }

  // Resolve OSM Turn Restrictions onto directed edge IDs
  const turnRestrictions: ResolvedTurnRestriction[] = [];
  const prohibitedTurns = new Map<number, Set<number>>();

  if (rawRestrictions.length > 0) {
    const addProhibited = (fromEdgeId: number, toEdgeId: number) => {
      let set = prohibitedTurns.get(fromEdgeId);
      if (!set) {
        set = new Set<number>();
        prohibitedTurns.set(fromEdgeId, set);
      }
      set.add(toEdgeId);
    };

    for (const r of rawRestrictions) {
      const viaNodeId = nodeMap.get(`osm_${r.viaNodeOsmId}`);
      if (viaNodeId === undefined) continue;

      const incomingEdges: number[] = [];
      for (let i = revOffsets[viaNodeId]; i < revOffsets[viaNodeId + 1]; i++) {
        const eid = revEdgeIds[i];
        if (edgeWayIds[eid] === r.fromWayId) {
          incomingEdges.push(eid);
        }
      }

      const matchingToEdges: number[] = [];
      const allOutgoingEdges: number[] = [];
      for (let i = offsets[viaNodeId]; i < offsets[viaNodeId + 1]; i++) {
        const eid = edgeIds[i];
        allOutgoingEdges.push(eid);
        if (edgeWayIds[eid] === r.toWayId) {
          matchingToEdges.push(eid);
        }
      }

      if (incomingEdges.length === 0 || matchingToEdges.length === 0) continue;

      const isOnlyRestriction = r.kind.startsWith('only_');

      for (const fromEdgeId of incomingEdges) {
        for (const toEdgeId of matchingToEdges) {
          turnRestrictions.push({
            fromEdgeId,
            viaNodeId,
            toEdgeId,
            kind: r.kind,
          });
        }

        if (isOnlyRestriction) {
          const allowedSet = new Set(matchingToEdges);
          for (const outEdgeId of allOutgoingEdges) {
            if (!allowedSet.has(outEdgeId)) {
              addProhibited(fromEdgeId, outEdgeId);
            }
          }
        } else {
          for (const toEdgeId of matchingToEdges) {
            addProhibited(fromEdgeId, toEdgeId);
          }
        }
      }
    }
  }

  return {
    nodeCount,
    edgeCount,
    nodeLats,
    nodeLngs,
    osmNodeIds,
    componentIds,
    componentCount,
    componentSizes: new Int32Array(compSizesList),
    largestComponentId,
    offsets,
    targets,
    edgeIds,
    lengths,
    speeds,
    revOffsets,
    revSources,
    revEdgeIds,
    edgeFrom,
    edgeTo,
    edgeLengths,
    edgeSpeeds,
    edgeWayIds,
    edgeHighwayCodes,
    edgeFlags,
    edgeNames,
    edgeGeometries,
    edgeGeometryOffsets,
    edgeGeometryCoords,
    turnRestrictions,
    prohibitedTurns,
    maxSpeed,
    bounds: {
      south: south === Infinity ? 0 : south,
      west: west === Infinity ? 0 : west,
      north: north === -Infinity ? 0 : north,
      east: east === -Infinity ? 0 : east,
    },
  };
}

export function createEmptyGraph(): RoadGraph {
  return {
    nodeCount: 0,
    edgeCount: 0,
    nodeLats: new Float64Array(0),
    nodeLngs: new Float64Array(0),
    osmNodeIds: new Float64Array(0),
    componentIds: new Int32Array(0),
    componentCount: 0,
    componentSizes: new Int32Array(0),
    largestComponentId: 0,
    offsets: new Int32Array(1),
    targets: new Int32Array(0),
    edgeIds: new Int32Array(0),
    lengths: new Float32Array(0),
    speeds: new Float32Array(0),
    revOffsets: new Int32Array(1),
    revSources: new Int32Array(0),
    revEdgeIds: new Int32Array(0),
    edgeFrom: new Int32Array(0),
    edgeTo: new Int32Array(0),
    edgeLengths: new Float32Array(0),
    edgeSpeeds: new Float32Array(0),
    edgeWayIds: new Float64Array(0),
    edgeHighwayCodes: new Uint8Array(0),
    edgeFlags: new Uint8Array(0),
    edgeNames: [],
    edgeGeometries: [],
    edgeGeometryOffsets: new Int32Array(1),
    edgeGeometryCoords: new Float64Array(0),
    turnRestrictions: [],
    prohibitedTurns: new Map(),
    maxSpeed: 1,
    bounds: { south: 0, west: 0, north: 0, east: 0 },
  };
}
