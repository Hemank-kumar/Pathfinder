import {
  BenchmarkConfig,
  BenchmarkReport,
  runRoadBenchmarkSuite,
} from '@/domain/benchmark/benchmarkEngine';
import {
  computeAlternativeRoutes,
  computeDistanceTimeMatrix,
  computeMultiWaypointRoute,
  computeReachabilityIsochrones,
  solveTSPExperiment,
} from '@/domain/analysis/geospatialAnalysis';
import {
  ExplorationDirection,
  MapBounds,
  RawTurnRestriction,
  RecordingLevel,
  RoadWay,
  TravelProfile,
} from '@/domain/types';
import {
  AlgorithmId,
  AlgorithmOptions,
  AlgorithmResult,
  GridData,
  Point,
} from '@/lib/algorithms/types';
import { runAlgorithm } from '@/lib/algorithms';
import {
  GraphAlgorithmId,
  GraphCostMode,
  GraphRun,
  GraphSearchOptions,
  runGraphAlgorithm,
} from '@/lib/algorithms/graphVersions';
import { RoadGraph, buildRoadGraph } from '@/lib/data/buildGraph';
import { GridMatrixData, rasterizeRoadsToGrid } from '@/lib/data/rasterize';
import {
  AnalysisResultPayload,
  AnalysisTaskPayload,
  WorkerRequest,
  WorkerResponse,
  collectGraphTransferables,
  deserializeRoadGraph,
  serializeRoadGraph,
} from './protocol';

export class WorkerCancelledError extends Error {
  constructor(message = 'Operation cancelled') {
    super(message);
    this.name = 'WorkerCancelledError';
  }
}

interface PendingRequest<T> {
  requestId: string;
  resolve: (value: T) => void;
  reject: (reason: unknown) => void;
  onProgress?: (phase: string, percent: number) => void;
}

export type WorkerFactory = () => Worker;

const defaultWorkerFactory: WorkerFactory = () =>
  new Worker(new URL('../../workers/compute.worker.ts', import.meta.url), {
    type: 'module',
  });

export class ComputeWorkerClient {
  private worker: Worker | null = null;
  private pending = new Map<string, PendingRequest<unknown>>();
  private activeGraphId: string | null = null;
  private activeGraphRef: RoadGraph | null = null;
  private seq = 0;
  private readonly factory: WorkerFactory;

  constructor(factory: WorkerFactory = defaultWorkerFactory) {
    this.factory = factory;
  }

  private isWorkerSupported(): boolean {
    return typeof Worker !== 'undefined';
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;

    const w = this.factory();
    w.onmessage = (event: MessageEvent<WorkerResponse>) => {
      const msg = event.data;
      const entry = this.pending.get(msg.requestId);
      if (!entry) return; // Stale or cancelled response ignored safely

      if (msg.type === 'PROGRESS') {
        entry.onProgress?.(msg.phase, msg.percent);
        return;
      }

      this.pending.delete(msg.requestId);

      if (msg.type === 'ERROR') {
        entry.reject(new Error(msg.message));
        return;
      }

      if (msg.type === 'BUILD_NETWORK_RESULT') {
        const graph = deserializeRoadGraph(msg.graph);
        this.activeGraphId = msg.graphId;
        this.activeGraphRef = graph;
        entry.resolve({ graph, gridData: msg.gridData });
        return;
      }

      if (msg.type === 'SET_GRAPH_OK') {
        entry.resolve(undefined);
        return;
      }

      if (msg.type === 'GRAPH_SEARCH_RESULT') {
        entry.resolve(msg.run);
        return;
      }

      if (msg.type === 'GRID_SEARCH_RESULT') {
        entry.resolve(msg.result);
        return;
      }

      if (msg.type === 'BENCHMARK_RESULT') {
        entry.resolve(msg.report);
        return;
      }

      if (msg.type === 'ANALYSIS_RESULT') {
        entry.resolve(msg.payload);
      }
    };

    w.onerror = (err) => {
      const message = err?.message || 'Worker crashed unexpectedly';
      for (const [, req] of this.pending) {
        req.reject(new Error(message));
      }
      this.pending.clear();
      this.terminateWorkerOnly();
    };

    this.worker = w;
    return w;
  }

  private terminateWorkerOnly(): void {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
  }

  private nextRequestId(prefix: string): string {
    this.seq += 1;
    return `${prefix}_${this.seq}`;
  }

  private sendRequest<T>(
    buildPayload: (requestId: string) => { msg: WorkerRequest; transfer?: Transferable[] },
    onProgress?: (phase: string, percent: number) => void
  ): { requestId: string; promise: Promise<T> } {
    const requestId = this.nextRequestId('req');
    const promise = new Promise<T>((resolve, reject) => {
      try {
        const w = this.ensureWorker();
        this.pending.set(requestId, {
          requestId,
          resolve: resolve as (val: unknown) => void,
          reject,
          onProgress,
        });
        const { msg, transfer } = buildPayload(requestId);
        w.postMessage(msg, transfer ?? []);
      } catch (err) {
        this.pending.delete(requestId);
        reject(err);
      }
    });
    return { requestId, promise };
  }

  public cancelRequest(requestId: string): void {
    const entry = this.pending.get(requestId);
    if (!entry) return;
    this.pending.delete(requestId);
    entry.reject(new WorkerCancelledError());
    // Terminate worker immediately so long synchronous loops stop during computation
    this.terminateWorkerOnly();
  }

  public cancelAll(): void {
    if (this.pending.size === 0) return;
    for (const [, entry] of this.pending) {
      entry.reject(new WorkerCancelledError());
    }
    this.pending.clear();
    this.terminateWorkerOnly();
  }

  public async setGraph(graphId: string, graph: RoadGraph): Promise<void> {
    this.activeGraphId = graphId;
    this.activeGraphRef = graph;

    if (!this.isWorkerSupported()) return;

    const serialized = serializeRoadGraph(graph, true);
    const transfer = collectGraphTransferables(serialized);
    const { promise } = this.sendRequest<void>((requestId) => ({
      msg: {
        type: 'SET_GRAPH',
        requestId,
        graphId,
        graph: serialized,
      },
      transfer,
    }));
    await promise;
  }

  public async buildNetwork(
    graphId: string,
    roads: RoadWay[],
    turnRestrictions: RawTurnRestriction[],
    bounds: MapBounds,
    options?: {
      targetResolution?: number;
      roadThickness?: number;
      onProgress?: (phase: string, percent: number) => void;
      onRequestCreated?: (requestId: string) => void;
    }
  ): Promise<{ graph: RoadGraph; gridData: GridMatrixData }> {
    if (!this.isWorkerSupported()) {
      const gridData = rasterizeRoadsToGrid(
        roads,
        bounds,
        options?.targetResolution ?? 120,
        options?.roadThickness ?? 1
      );
      const graph = buildRoadGraph(roads, turnRestrictions);
      this.activeGraphId = graphId;
      this.activeGraphRef = graph;
      return { graph, gridData };
    }

    const { requestId, promise } = this.sendRequest<{
      graph: RoadGraph;
      gridData: GridMatrixData;
    }>(
      (reqId) => ({
        msg: {
          type: 'BUILD_NETWORK',
          requestId: reqId,
          graphId,
          roads,
          turnRestrictions,
          bounds,
          targetResolution: options?.targetResolution,
          roadThickness: options?.roadThickness,
        },
      }),
      options?.onProgress
    );
    options?.onRequestCreated?.(requestId);
    return promise;
  }

  public async runGraphSearch(
    graphId: string,
    graph: RoadGraph,
    algorithm: GraphAlgorithmId,
    startNode: number,
    endNode: number,
    costMode: GraphCostMode,
    profile: TravelProfile,
    recordingLevel: RecordingLevel = 'full',
    onRequestCreated?: (requestId: string) => void,
    explorationDirection: ExplorationDirection = 'forward',
    options?: GraphSearchOptions
  ): Promise<GraphRun> {
    if (!this.isWorkerSupported()) {
      return runGraphAlgorithm(
        algorithm,
        graph,
        startNode,
        endNode,
        costMode,
        profile,
        recordingLevel,
        explorationDirection,
        options
      );
    }

    // Re-sync graph into worker only if worker respawned or graph changed
    if (!this.worker || this.activeGraphId !== graphId || this.activeGraphRef !== graph) {
      await this.setGraph(graphId, graph);
    }

    const { requestId, promise } = this.sendRequest<GraphRun>((reqId) => ({
      msg: {
        type: 'RUN_GRAPH_SEARCH',
        requestId: reqId,
        graphId,
        algorithm,
        startNode,
        endNode,
        costMode,
        profile,
        recordingLevel,
        explorationDirection,
        options,
      },
    }));
    onRequestCreated?.(requestId);
    return promise;
  }

  public async runGridSearch(
    algorithm: AlgorithmId,
    grid: GridData,
    start: Point,
    end: Point,
    options: AlgorithmOptions,
    onRequestCreated?: (requestId: string) => void
  ): Promise<AlgorithmResult> {
    if (!this.isWorkerSupported()) {
      return runAlgorithm(algorithm, grid, start, end, options);
    }

    const { requestId, promise } = this.sendRequest<AlgorithmResult>((reqId) => ({
      msg: {
        type: 'RUN_GRID_SEARCH',
        requestId: reqId,
        algorithm,
        grid: {
          width: grid.width,
          height: grid.height,
          cells: new Uint8Array(grid.cells),
          weights: grid.weights ? new Float32Array(grid.weights) : undefined,
        },
        start,
        end,
        options,
      },
    }));
    onRequestCreated?.(requestId);
    return promise;
  }

  public async runBenchmark(
    config: BenchmarkConfig,
    options?: {
      graphId?: string;
      graph?: RoadGraph | null;
      activeName?: string;
      onProgress?: (phase: string, percent: number) => void;
      onRequestCreated?: (requestId: string) => void;
    }
  ): Promise<BenchmarkReport> {
    if (!this.isWorkerSupported()) {
      return runRoadBenchmarkSuite(
        config,
        options?.graph ?? null,
        options?.activeName,
        (pct) => options?.onProgress?.('benchmarking', pct)
      );
    }

    if (
      config.datasetId === 'active' &&
      options?.graph &&
      options?.graphId &&
      (!this.worker ||
        this.activeGraphId !== options.graphId ||
        this.activeGraphRef !== options.graph)
    ) {
      await this.setGraph(options.graphId, options.graph);
    }

    const { requestId, promise } = this.sendRequest<BenchmarkReport>(
      (reqId) => ({
        msg: {
          type: 'RUN_BENCHMARK',
          requestId: reqId,
          graphId: options?.graphId,
          activeName: options?.activeName,
          config,
        },
      }),
      options?.onProgress
    );
    options?.onRequestCreated?.(requestId);
    return promise;
  }

  public async runAnalysis(
    graphId: string,
    graph: RoadGraph,
    task: AnalysisTaskPayload,
    onRequestCreated?: (requestId: string) => void
  ): Promise<AnalysisResultPayload> {
    if (!this.isWorkerSupported()) {
      switch (task.kind) {
        case 'isochrone':
          return {
            kind: 'isochrone',
            result: computeReachabilityIsochrones(
              graph,
              task.originNode,
              task.cutoffs,
              task.metric,
              task.profile
            ),
          };
        case 'matrix':
          return {
            kind: 'matrix',
            result: computeDistanceTimeMatrix(graph, task.nodes, task.profile, task.mode),
          };
        case 'tsp':
          return {
            kind: 'tsp',
            result: solveTSPExperiment(
              graph,
              task.stops,
              task.method,
              task.roundTrip,
              task.mode,
              task.profile
            ),
          };
        case 'multi_waypoint':
          return {
            kind: 'multi_waypoint',
            result: computeMultiWaypointRoute(graph, task.stops, task.mode, task.profile),
          };
        case 'alternatives':
          return {
            kind: 'alternatives',
            result: computeAlternativeRoutes(
              graph,
              task.startNode,
              task.endNode,
              task.k,
              task.mode,
              task.profile
            ),
          };
      }
    }

    if (!this.worker || this.activeGraphId !== graphId || this.activeGraphRef !== graph) {
      await this.setGraph(graphId, graph);
    }

    const { requestId, promise } = this.sendRequest<AnalysisResultPayload>((reqId) => ({
      msg: {
        type: 'RUN_ANALYSIS',
        requestId: reqId,
        graphId,
        task,
      },
    }));
    onRequestCreated?.(requestId);
    return promise;
  }

  public dispose(): void {
    this.cancelAll();
    this.activeGraphId = null;
    this.activeGraphRef = null;
  }
}

export const computeWorkerClient = new ComputeWorkerClient();
