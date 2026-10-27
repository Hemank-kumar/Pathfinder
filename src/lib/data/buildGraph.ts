import { RoadWay } from './rasterize';
import { haversineDistanceMeters } from './geo';

export interface RoadGraph {
  nodeCount: number;
  edgeCount: number;
  // Node coordinates (indexed by node id 0..nodeCount-1)
  nodeLats: Float64Array;
  nodeLngs: Float64Array;
  // CSR Adjacency
  offsets: Int32Array;        // length = nodeCount + 1
  targets: Int32Array;        // length = total directed edges
  edgeIds: Int32Array;        // length = total directed edges
  lengths: Float32Array;      // length = total directed edges (meters)
  speeds: Float32Array;       // length = total directed edges (m/s)

  // Edge lookup (indexed by edgeId 0..edgeCount-1)
  edgeFrom: Int32Array;
  edgeTo: Int32Array;
  edgeLengths: Float32Array;
  edgeSpeeds: Float32Array;
  edgeGeometries: [number, number][][]; // [lat, lng][] polyline points

  maxSpeed: number;           // maximum speed in m/s across graph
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
  pedestrian: 10,
  footway: 5,
  path: 10,
  cycleway: 15,
};

const DEFAULT_SPEED_KMH = 30;

export function getRoadSpeedMs(highwayType: string, maxspeedTag?: number): number {
  if (typeof maxspeedTag === 'number' && maxspeedTag > 0) {
    return (maxspeedTag * 1000) / 3600;
  }
  const kmh = DEFAULT_SPEEDS_KMH[highwayType] ?? DEFAULT_SPEED_KMH;
  return (kmh * 1000) / 3600;
}

interface RawEdge {
  fromNodeKey: string;
  toNodeKey: string;
  fromCoord: [number, number];
  toCoord: [number, number];
  geometry: [number, number][];
  length: number;
  speed: number;
}

/**
 * Builds a topological road graph (CSR-based) from raw road ways.
 * 1. Identifies intersections (nodes shared by >= 2 ways or way terminals).
 * 2. Extracts road segments with curved intermediate geometry.
 * 3. Handles oneway rules, roundabouts, and speed assignments.
 * 4. Filters to the Largest Connected Component (LCC).
 */
export function buildRoadGraph(roads: RoadWay[]): RoadGraph {
  if (!roads || roads.length === 0) {
    return createEmptyGraph();
  }

  // 1. First pass: count node occurrences to find intersections
  const nodeOccurrences = new Map<string, number>();
  const isTerminal = new Set<string>();
  const coordMap = new Map<string, [number, number]>();

  const getNodeKey = (road: RoadWay, idx: number): string => {
    if (road.nodeIds && road.nodeIds[idx] !== undefined) {
      return `osm_${road.nodeIds[idx]}`;
    }
    const [lat, lng] = road.points[idx];
    return `${lat.toFixed(7)},${lng.toFixed(7)}`;
  };

  for (const road of roads) {
    if (!road.points || road.points.length < 2) continue;

    // Filter non-navigable
    if (['proposed', 'abandoned', 'construction', 'platform', 'raceway'].includes(road.type)) {
      continue;
    }

    const n = road.points.length;
    for (let i = 0; i < n; i++) {
      const key = getNodeKey(road, i);
      nodeOccurrences.set(key, (nodeOccurrences.get(key) || 0) + 1);
      coordMap.set(key, road.points[i]);

      if (i === 0 || i === n - 1) {
        isTerminal.add(key);
      }
    }
  }

  // A point is a graph node if it is a way terminal, or shared across multiple ways (or loops)
  const isGraphNode = (key: string): boolean => {
    return isTerminal.has(key) || (nodeOccurrences.get(key) ?? 0) >= 2;
  };

  // 2. Second pass: split ways into edges between consecutive graph nodes
  const rawEdges: RawEdge[] = [];

  for (const road of roads) {
    if (!road.points || road.points.length < 2) continue;
    if (['proposed', 'abandoned', 'construction', 'platform', 'raceway'].includes(road.type)) {
      continue;
    }

    const speed = getRoadSpeedMs(road.type, road.maxspeed);

    // Oneway resolution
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
        // We reached the next intersection node
        const fromKey = getNodeKey(road, segmentStartIdx);
        const toKey = key;

        // Collect intermediate geometry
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

        // Avoid zero-length edges between identical nodes
        if (fromKey !== toKey || geom.length > 2) {
          const fromCoord = coordMap.get(fromKey)!;
          const toCoord = coordMap.get(toKey)!;

          if (isReverse) {
            // One-way backwards
            rawEdges.push({
              fromNodeKey: toKey,
              toNodeKey: fromKey,
              fromCoord: toCoord,
              toCoord: fromCoord,
              geometry: [...geom].reverse(),
              length: lengthMeters,
              speed,
            });
          } else if (isOneWay) {
            // One-way forward
            rawEdges.push({
              fromNodeKey: fromKey,
              toNodeKey: toKey,
              fromCoord,
              toCoord,
              geometry: geom,
              length: lengthMeters,
              speed,
            });
          } else {
            // Two-way
            rawEdges.push({
              fromNodeKey: fromKey,
              toNodeKey: toKey,
              fromCoord,
              toCoord,
              geometry: geom,
              length: lengthMeters,
              speed,
            });
            rawEdges.push({
              fromNodeKey: toKey,
              toNodeKey: fromKey,
              fromCoord: toCoord,
              toCoord: fromCoord,
              geometry: [...geom].reverse(),
              length: lengthMeters,
              speed,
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

  // 3. Find Largest Connected Component (LCC)
  // Build undirected adjacency across active node keys
  const allNodesSet = new Set<string>();
  for (const edge of rawEdges) {
    allNodesSet.add(edge.fromNodeKey);
    allNodesSet.add(edge.toNodeKey);
  }

  const undirectedAdj = new Map<string, string[]>();
  for (const node of allNodesSet) {
    undirectedAdj.set(node, []);
  }
  for (const edge of rawEdges) {
    undirectedAdj.get(edge.fromNodeKey)!.push(edge.toNodeKey);
    undirectedAdj.get(edge.toNodeKey)!.push(edge.fromNodeKey);
  }

  const visitedComponents = new Set<string>();
  let largestComponentNodes = new Set<string>();

  for (const node of allNodesSet) {
    if (visitedComponents.has(node)) continue;

    const currentComponent = new Set<string>();
    const queue = [node];
    visitedComponents.add(node);
    currentComponent.add(node);

    let head = 0;
    while (head < queue.length) {
      const u = queue[head++];
      const neighbors = undirectedAdj.get(u) || [];
      for (const v of neighbors) {
        if (!visitedComponents.has(v)) {
          visitedComponents.add(v);
          currentComponent.add(v);
          queue.push(v);
        }
      }
    }

    if (currentComponent.size > largestComponentNodes.size) {
      largestComponentNodes = currentComponent;
    }
  }

  // Filter edges to only those in the LCC
  const lccEdges = rawEdges.filter(
    (e) => largestComponentNodes.has(e.fromNodeKey) && largestComponentNodes.has(e.toNodeKey)
  );

  // Map LCC nodes to compact indices 0..nodeCount-1
  const nodeMap = new Map<string, number>();
  const nodeLatsArr: number[] = [];
  const nodeLngsArr: number[] = [];

  let south = Infinity;
  let west = Infinity;
  let north = -Infinity;
  let east = -Infinity;

  let nextNodeId = 0;
  for (const nodeKey of largestComponentNodes) {
    nodeMap.set(nodeKey, nextNodeId++);
    const coord = coordMap.get(nodeKey)!;
    nodeLatsArr.push(coord[0]);
    nodeLngsArr.push(coord[1]);

    if (coord[0] < south) south = coord[0];
    if (coord[0] > north) north = coord[0];
    if (coord[1] < west) west = coord[1];
    if (coord[1] > east) east = coord[1];
  }

  const nodeCount = nextNodeId;
  const edgeCount = lccEdges.length;

  const nodeLats = new Float64Array(nodeLatsArr);
  const nodeLngs = new Float64Array(nodeLngsArr);

  // Group edges by fromNode to construct CSR
  interface MappedEdge {
    edgeId: number;
    from: number;
    to: number;
    length: number;
    speed: number;
    geometry: [number, number][];
  }

  const mappedEdges: MappedEdge[] = [];
  let maxSpeed = 1;

  for (let i = 0; i < edgeCount; i++) {
    const raw = lccEdges[i];
    const from = nodeMap.get(raw.fromNodeKey)!;
    const to = nodeMap.get(raw.toNodeKey)!;
    if (raw.speed > maxSpeed) {
      maxSpeed = raw.speed;
    }

    mappedEdges.push({
      edgeId: i,
      from,
      to,
      length: raw.length,
      speed: raw.speed,
      geometry: raw.geometry,
    });
  }

  // Sort edges by `from` node ascending for CSR offsets
  mappedEdges.sort((a, b) => a.from - b.from);

  // Edge lookup arrays
  const edgeFrom = new Int32Array(edgeCount);
  const edgeTo = new Int32Array(edgeCount);
  const edgeLengths = new Float32Array(edgeCount);
  const edgeSpeeds = new Float32Array(edgeCount);
  const edgeGeometries: [number, number][][] = new Array(edgeCount);

  // CSR arrays
  const offsets = new Int32Array(nodeCount + 1);
  const targets = new Int32Array(edgeCount);
  const edgeIds = new Int32Array(edgeCount);
  const lengths = new Float32Array(edgeCount);
  const speeds = new Float32Array(edgeCount);

  // Count out-degrees
  for (let i = 0; i < edgeCount; i++) {
    offsets[mappedEdges[i].from + 1]++;
  }

  // Prefix sums
  for (let i = 1; i <= nodeCount; i++) {
    offsets[i] += offsets[i - 1];
  }

  // Populate CSR and Edge tables
  for (let i = 0; i < edgeCount; i++) {
    const edge = mappedEdges[i];
    targets[i] = edge.to;
    edgeIds[i] = edge.edgeId;
    lengths[i] = edge.length;
    speeds[i] = edge.speed;

    edgeFrom[edge.edgeId] = edge.from;
    edgeTo[edge.edgeId] = edge.to;
    edgeLengths[edge.edgeId] = edge.length;
    edgeSpeeds[edge.edgeId] = edge.speed;
    edgeGeometries[edge.edgeId] = edge.geometry;
  }

  return {
    nodeCount,
    edgeCount,
    nodeLats,
    nodeLngs,
    offsets,
    targets,
    edgeIds,
    lengths,
    speeds,
    edgeFrom,
    edgeTo,
    edgeLengths,
    edgeSpeeds,
    edgeGeometries,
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
    offsets: new Int32Array(1),
    targets: new Int32Array(0),
    edgeIds: new Int32Array(0),
    lengths: new Float32Array(0),
    speeds: new Float32Array(0),
    edgeFrom: new Int32Array(0),
    edgeTo: new Int32Array(0),
    edgeLengths: new Float32Array(0),
    edgeSpeeds: new Float32Array(0),
    edgeGeometries: [],
    maxSpeed: 1,
    bounds: { south: 0, west: 0, north: 0, east: 0 },
  };
}
