/// <reference lib="webworker" />

import { runRoadBenchmarkSuite } from '@/domain/benchmark/benchmarkEngine';
import {
  computeAlternativeRoutes,
  computeDistanceTimeMatrix,
  computeMultiWaypointRoute,
  computeReachabilityIsochrones,
  solveTSPExperiment,
} from '@/domain/analysis/geospatialAnalysis';
import { runAlgorithm } from '@/lib/algorithms';
import { runGraphAlgorithm } from '@/lib/algorithms/graphVersions';
import { RoadGraph, buildRoadGraph } from '@/lib/data/buildGraph';
import { rasterizeRoadsToGrid } from '@/lib/data/rasterize';
import {
  WorkerRequest,
  WorkerResponse,
  collectGraphRunTransferables,
  collectGraphTransferables,
  deserializeRoadGraph,
  serializeRoadGraph,
} from '@/infrastructure/workers/protocol';

let cachedGraphId: string | null = null;
let cachedGraph: RoadGraph | null = null;

function post(msg: WorkerResponse, transfer: Transferable[] = []): void {
  self.postMessage(msg, transfer);
}

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const req = event.data;

  try {
    switch (req.type) {
      case 'BUILD_NETWORK': {
        post({
          type: 'PROGRESS',
          requestId: req.requestId,
          phase: 'rasterizing',
          percent: 25,
        });
        const gridData = rasterizeRoadsToGrid(
          req.roads,
          req.bounds,
          req.targetResolution ?? 120,
          req.roadThickness ?? 1
        );

        post({
          type: 'PROGRESS',
          requestId: req.requestId,
          phase: 'building_graph',
          percent: 65,
        });
        const graph = buildRoadGraph(req.roads, req.turnRestrictions);
        cachedGraphId = req.graphId;
        cachedGraph = graph;

        // Clone buffers so worker keeps un-detached cachedGraph while transferring buffers to main thread
        const serialized = serializeRoadGraph(graph, true);
        const gridMatrixCopy = new Uint8Array(gridData.matrix);
        const transferables: Transferable[] = [
          ...collectGraphTransferables(serialized),
          gridMatrixCopy.buffer,
        ];

        post(
          {
            type: 'BUILD_NETWORK_RESULT',
            requestId: req.requestId,
            graphId: req.graphId,
            graph: serialized,
            gridData: {
              ...gridData,
              matrix: gridMatrixCopy,
            },
          },
          transferables
        );
        break;
      }

      case 'SET_GRAPH': {
        cachedGraphId = req.graphId;
        cachedGraph = deserializeRoadGraph(req.graph);
        post({
          type: 'SET_GRAPH_OK',
          requestId: req.requestId,
          graphId: req.graphId,
        });
        break;
      }

      case 'RUN_GRAPH_SEARCH': {
        if (!cachedGraph || cachedGraphId !== req.graphId) {
          post({
            type: 'ERROR',
            requestId: req.requestId,
            message: 'Graph not loaded in worker. Please re-sync graph.',
          });
          return;
        }

        const run = runGraphAlgorithm(
          req.algorithm,
          cachedGraph,
          req.startNode,
          req.endNode,
          req.costMode,
          req.profile,
          req.recordingLevel,
          req.explorationDirection ?? 'forward',
          req.options
        );
        const transferables = collectGraphRunTransferables(run);
        post(
          {
            type: 'GRAPH_SEARCH_RESULT',
            requestId: req.requestId,
            run,
          },
          transferables
        );
        break;
      }

      case 'RUN_GRID_SEARCH': {
        const result = runAlgorithm(
          req.algorithm,
          req.grid,
          req.start,
          req.end,
          req.options
        );
        post({
          type: 'GRID_SEARCH_RESULT',
          requestId: req.requestId,
          result,
        });
        break;
      }

      case 'RUN_BENCHMARK': {
        const useActive =
          req.config.datasetId === 'active' &&
          cachedGraph !== null &&
          (!req.graphId || cachedGraphId === req.graphId);
        const report = runRoadBenchmarkSuite(
          req.config,
          useActive ? cachedGraph : null,
          req.activeName,
          (percent) => {
            post({
              type: 'PROGRESS',
              requestId: req.requestId,
              phase: 'benchmarking',
              percent,
            });
          }
        );
        post({
          type: 'BENCHMARK_RESULT',
          requestId: req.requestId,
          report,
        });
        break;
      }

      case 'RUN_ANALYSIS': {
        if (!cachedGraph || cachedGraphId !== req.graphId) {
          post({
            type: 'ERROR',
            requestId: req.requestId,
            message: 'Graph not loaded in worker. Please re-sync graph.',
          });
          return;
        }
        const task = req.task;
        switch (task.kind) {
          case 'isochrone': {
            const result = computeReachabilityIsochrones(
              cachedGraph,
              task.originNode,
              task.cutoffs,
              task.metric,
              task.profile
            );
            post(
              { type: 'ANALYSIS_RESULT', requestId: req.requestId, payload: { kind: 'isochrone', result } },
              [result.nodeBuckets.buffer, result.edgeBuckets.buffer, result.nodeCosts.buffer]
            );
            break;
          }
          case 'matrix': {
            const result = computeDistanceTimeMatrix(
              cachedGraph,
              task.nodes,
              task.profile,
              task.mode
            );
            post({
              type: 'ANALYSIS_RESULT',
              requestId: req.requestId,
              payload: { kind: 'matrix', result },
            });
            break;
          }
          case 'tsp': {
            const result = solveTSPExperiment(
              cachedGraph,
              task.stops,
              task.method,
              task.roundTrip,
              task.mode,
              task.profile
            );
            post(
              { type: 'ANALYSIS_RESULT', requestId: req.requestId, payload: { kind: 'tsp', result } },
              [result.pathNodes.buffer, result.pathEdges.buffer]
            );
            break;
          }
          case 'multi_waypoint': {
            const result = computeMultiWaypointRoute(
              cachedGraph,
              task.stops,
              task.mode,
              task.profile
            );
            post({
              type: 'ANALYSIS_RESULT',
              requestId: req.requestId,
              payload: { kind: 'multi_waypoint', result },
            });
            break;
          }
          case 'alternatives': {
            const result = computeAlternativeRoutes(
              cachedGraph,
              task.startNode,
              task.endNode,
              task.k,
              task.mode,
              task.profile
            );
            post({
              type: 'ANALYSIS_RESULT',
              requestId: req.requestId,
              payload: { kind: 'alternatives', result },
            });
            break;
          }
        }
        break;
      }
    }
  } catch (err: unknown) {
    post({
      type: 'ERROR',
      requestId: req.requestId,
      message: err instanceof Error ? err.message : 'Worker computation failed',
    });
  }
};
