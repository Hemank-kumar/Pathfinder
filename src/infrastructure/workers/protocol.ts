import {
  ExplorationDirection,
  MapBounds,
  RawTurnRestriction,
  RecordingLevel,
  RoadWay,
  TravelProfile,
} from '@/domain/types';
import {
  BenchmarkConfig,
  BenchmarkReport,
} from '@/domain/benchmark/benchmarkEngine';
import {
  AlternativeRoutesResult,
  DistanceTimeMatrixResult,
  IsochroneResult,
  MultiWaypointRouteResult,
  TspExperimentResult,
  TspMethod,
} from '@/domain/analysis/geospatialAnalysis';
import {
  AlgorithmId,
  AlgorithmOptions,
  AlgorithmResult,
  GridData,
  Point,
} from '@/lib/algorithms/types';
import {
  GraphAlgorithmId,
  GraphCostMode,
  GraphRun,
  GraphSearchOptions,
} from '@/lib/algorithms/graphVersions';
import {
  ResolvedTurnRestriction,
  RoadGraph,
} from '@/lib/data/buildGraph';
import { GridMatrixData } from '@/lib/data/rasterize';

export interface SerializedRoadGraph {
  nodeCount: number;
  edgeCount: number;
  nodeLats: Float64Array;
  nodeLngs: Float64Array;
  osmNodeIds: Float64Array;
  componentIds: Int32Array;
  componentCount: number;
  componentSizes: Int32Array;
  largestComponentId: number;
  offsets: Int32Array;
  targets: Int32Array;
  edgeIds: Int32Array;
  lengths: Float32Array;
  speeds: Float32Array;
  revOffsets: Int32Array;
  revSources: Int32Array;
  revEdgeIds: Int32Array;
  edgeFrom: Int32Array;
  edgeTo: Int32Array;
  edgeLengths: Float32Array;
  edgeSpeeds: Float32Array;
  edgeWayIds: Float64Array;
  edgeHighwayCodes: Uint8Array;
  edgeFlags: Uint8Array;
  edgeNames: (string | undefined)[];
  edgeGeometryOffsets: Int32Array;
  edgeGeometryCoords: Float64Array;
  turnRestrictions: ResolvedTurnRestriction[];
  prohibitedTurnPairs: [number, number[]][];
  maxSpeed: number;
  bounds: MapBounds;
}

export type AnalysisTaskPayload =
  | {
      kind: 'isochrone';
      originNode: number;
      cutoffs: number[];
      metric: 'time' | 'distance';
      profile: TravelProfile;
    }
  | {
      kind: 'matrix';
      nodes: number[];
      profile: TravelProfile;
      mode: GraphCostMode;
    }
  | {
      kind: 'tsp';
      stops: number[];
      method: TspMethod;
      roundTrip: boolean;
      mode: GraphCostMode;
      profile: TravelProfile;
    }
  | {
      kind: 'multi_waypoint';
      stops: number[];
      mode: GraphCostMode;
      profile: TravelProfile;
    }
  | {
      kind: 'alternatives';
      startNode: number;
      endNode: number;
      k: number;
      mode: GraphCostMode;
      profile: TravelProfile;
    };

export type AnalysisResultPayload =
  | { kind: 'isochrone'; result: IsochroneResult }
  | { kind: 'matrix'; result: DistanceTimeMatrixResult }
  | { kind: 'tsp'; result: TspExperimentResult }
  | { kind: 'multi_waypoint'; result: MultiWaypointRouteResult }
  | { kind: 'alternatives'; result: AlternativeRoutesResult };

export type WorkerRequest =
  | {
      type: 'BUILD_NETWORK';
      requestId: string;
      graphId: string;
      roads: RoadWay[];
      turnRestrictions: RawTurnRestriction[];
      bounds: MapBounds;
      targetResolution?: number;
      roadThickness?: number;
    }
  | {
      type: 'SET_GRAPH';
      requestId: string;
      graphId: string;
      graph: SerializedRoadGraph;
    }
  | {
      type: 'RUN_GRAPH_SEARCH';
      requestId: string;
      graphId: string;
      algorithm: GraphAlgorithmId;
      startNode: number;
      endNode: number;
      costMode: GraphCostMode;
      profile: TravelProfile;
      recordingLevel: RecordingLevel;
      explorationDirection?: ExplorationDirection;
      options?: GraphSearchOptions;
    }
  | {
      type: 'RUN_GRID_SEARCH';
      requestId: string;
      algorithm: AlgorithmId;
      grid: GridData;
      start: Point;
      end: Point;
      options: AlgorithmOptions;
    }
  | {
      type: 'RUN_BENCHMARK';
      requestId: string;
      graphId?: string;
      activeName?: string;
      config: BenchmarkConfig;
    }
  | {
      type: 'RUN_ANALYSIS';
      requestId: string;
      graphId: string;
      task: AnalysisTaskPayload;
    };

export type WorkerResponse =
  | {
      type: 'PROGRESS';
      requestId: string;
      phase: 'rasterizing' | 'building_graph' | 'routing' | 'benchmarking';
      percent: number;
    }
  | {
      type: 'BUILD_NETWORK_RESULT';
      requestId: string;
      graphId: string;
      graph: SerializedRoadGraph;
      gridData: GridMatrixData;
    }
  | {
      type: 'SET_GRAPH_OK';
      requestId: string;
      graphId: string;
    }
  | {
      type: 'GRAPH_SEARCH_RESULT';
      requestId: string;
      run: GraphRun;
    }
  | {
      type: 'GRID_SEARCH_RESULT';
      requestId: string;
      result: AlgorithmResult;
    }
  | {
      type: 'BENCHMARK_RESULT';
      requestId: string;
      report: BenchmarkReport;
    }
  | {
      type: 'ANALYSIS_RESULT';
      requestId: string;
      payload: AnalysisResultPayload;
    }
  | {
      type: 'ERROR';
      requestId: string;
      message: string;
    };

export function serializeRoadGraph(
  graph: RoadGraph,
  cloneBuffers: boolean = false
): SerializedRoadGraph {
  const prohibitedTurnPairs: [number, number[]][] = [];
  graph.prohibitedTurns.forEach((toSet, fromEdge) => {
    prohibitedTurnPairs.push([fromEdge, Array.from(toSet)]);
  });

  const cF64 = (a: Float64Array) => (cloneBuffers ? new Float64Array(a) : a);
  const cF32 = (a: Float32Array) => (cloneBuffers ? new Float32Array(a) : a);
  const cI32 = (a: Int32Array) => (cloneBuffers ? new Int32Array(a) : a);
  const cU8 = (a: Uint8Array) => (cloneBuffers ? new Uint8Array(a) : a);

  return {
    nodeCount: graph.nodeCount,
    edgeCount: graph.edgeCount,
    nodeLats: cF64(graph.nodeLats),
    nodeLngs: cF64(graph.nodeLngs),
    osmNodeIds: cF64(graph.osmNodeIds),
    componentIds: cI32(graph.componentIds),
    componentCount: graph.componentCount,
    componentSizes: cI32(graph.componentSizes),
    largestComponentId: graph.largestComponentId,
    offsets: cI32(graph.offsets),
    targets: cI32(graph.targets),
    edgeIds: cI32(graph.edgeIds),
    lengths: cF32(graph.lengths),
    speeds: cF32(graph.speeds),
    revOffsets: cI32(graph.revOffsets),
    revSources: cI32(graph.revSources),
    revEdgeIds: cI32(graph.revEdgeIds),
    edgeFrom: cI32(graph.edgeFrom),
    edgeTo: cI32(graph.edgeTo),
    edgeLengths: cF32(graph.edgeLengths),
    edgeSpeeds: cF32(graph.edgeSpeeds),
    edgeWayIds: cF64(graph.edgeWayIds),
    edgeHighwayCodes: cU8(graph.edgeHighwayCodes),
    edgeFlags: cU8(graph.edgeFlags),
    edgeNames: graph.edgeNames,
    edgeGeometryOffsets: cI32(graph.edgeGeometryOffsets),
    edgeGeometryCoords: cF64(graph.edgeGeometryCoords),
    turnRestrictions: graph.turnRestrictions,
    prohibitedTurnPairs,
    maxSpeed: graph.maxSpeed,
    bounds: graph.bounds,
  };
}

export function deserializeRoadGraph(payload: SerializedRoadGraph): RoadGraph {
  const edgeGeometries: [number, number][][] = new Array(payload.edgeCount);
  for (let e = 0; e < payload.edgeCount; e++) {
    const start = payload.edgeGeometryOffsets[e];
    const end = payload.edgeGeometryOffsets[e + 1];
    const poly: [number, number][] = new Array(Math.max(0, end - start));
    for (let p = start; p < end; p++) {
      poly[p - start] = [
        payload.edgeGeometryCoords[p * 2],
        payload.edgeGeometryCoords[p * 2 + 1],
      ];
    }
    edgeGeometries[e] = poly;
  }

  const prohibitedTurns = new Map<number, Set<number>>();
  for (const [fromEdge, toList] of payload.prohibitedTurnPairs) {
    prohibitedTurns.set(fromEdge, new Set(toList));
  }

  return {
    nodeCount: payload.nodeCount,
    edgeCount: payload.edgeCount,
    nodeLats: payload.nodeLats,
    nodeLngs: payload.nodeLngs,
    osmNodeIds: payload.osmNodeIds,
    componentIds: payload.componentIds,
    componentCount: payload.componentCount,
    componentSizes: payload.componentSizes,
    largestComponentId: payload.largestComponentId,
    offsets: payload.offsets,
    targets: payload.targets,
    edgeIds: payload.edgeIds,
    lengths: payload.lengths,
    speeds: payload.speeds,
    revOffsets: payload.revOffsets,
    revSources: payload.revSources,
    revEdgeIds: payload.revEdgeIds,
    edgeFrom: payload.edgeFrom,
    edgeTo: payload.edgeTo,
    edgeLengths: payload.edgeLengths,
    edgeSpeeds: payload.edgeSpeeds,
    edgeWayIds: payload.edgeWayIds,
    edgeHighwayCodes: payload.edgeHighwayCodes,
    edgeFlags: payload.edgeFlags,
    edgeNames: payload.edgeNames,
    edgeGeometries,
    edgeGeometryOffsets: payload.edgeGeometryOffsets,
    edgeGeometryCoords: payload.edgeGeometryCoords,
    turnRestrictions: payload.turnRestrictions,
    prohibitedTurns,
    maxSpeed: payload.maxSpeed,
    bounds: payload.bounds,
  };
}

export function collectGraphTransferables(g: SerializedRoadGraph): Transferable[] {
  return [
    g.nodeLats.buffer,
    g.nodeLngs.buffer,
    g.osmNodeIds.buffer,
    g.componentIds.buffer,
    g.componentSizes.buffer,
    g.offsets.buffer,
    g.targets.buffer,
    g.edgeIds.buffer,
    g.lengths.buffer,
    g.speeds.buffer,
    g.revOffsets.buffer,
    g.revSources.buffer,
    g.revEdgeIds.buffer,
    g.edgeFrom.buffer,
    g.edgeTo.buffer,
    g.edgeLengths.buffer,
    g.edgeSpeeds.buffer,
    g.edgeWayIds.buffer,
    g.edgeHighwayCodes.buffer,
    g.edgeFlags.buffer,
    g.edgeGeometryOffsets.buffer,
    g.edgeGeometryCoords.buffer,
  ];
}

export function collectGraphRunTransferables(run: GraphRun): Transferable[] {
  const buffers: Transferable[] = [
    run.edgeIds.buffer,
    run.fromNodes.buffer,
    run.toNodes.buffer,
    run.kinds.buffer,
    run.pathNodes.buffer,
    run.pathEdges.buffer,
  ];
  if (run.edgeFractions) {
    buffers.push(run.edgeFractions.buffer);
  }
  if (run.directions) {
    buffers.push(run.directions.buffer);
  }
  if (run.gCosts) {
    buffers.push(run.gCosts.buffer);
  }
  if (run.fCosts) {
    buffers.push(run.fCosts.buffer);
  }
  if (run.alternativePaths) {
    for (const alt of run.alternativePaths) {
      buffers.push(alt.pathNodes.buffer, alt.pathEdges.buffer);
    }
  }
  return buffers;
}
