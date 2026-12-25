import { describe, it, expect } from 'vitest';
import { buildRoadGraph } from '@/lib/data/buildGraph';
import { rasterizeRoadsToGrid } from '@/lib/data/rasterize';
import { runGraphAStar } from '@/lib/algorithms/graphVersions/graphAStar';
import { astar } from '@/lib/algorithms/astar';
import {
  deserializeRoadGraph,
  serializeRoadGraph,
  WorkerRequest,
  WorkerResponse,
} from '@/infrastructure/workers/protocol';
import {
  ComputeWorkerClient,
  WorkerCancelledError,
} from '@/infrastructure/workers/workerClient';
import {
  DatasetCacheManager,
  buildDatasetCacheKey,
} from '@/infrastructure/cache/datasetCache';
import { BUNDLED_DATASETS } from '@/infrastructure/datasets/bundledDatasets';

describe('Phase 3: Recording Levels, Serialization, Cache & Worker Protocol', () => {
  it('supports none, compact, and full recording levels without affecting optimality', () => {
    const paris = BUNDLED_DATASETS[0];
    const graph = buildRoadGraph(paris.roads, paris.turnRestrictions);
    const startNode = 0;
    const endNode = Math.min(graph.nodeCount - 1, 40);

    const fullRun = runGraphAStar(graph, startNode, endNode, 'shortest', 'driving', 'full');
    const compactRun = runGraphAStar(graph, startNode, endNode, 'shortest', 'driving', 'compact');
    const noneRun = runGraphAStar(graph, startNode, endNode, 'shortest', 'driving', 'none');

    expect(fullRun.found).toBe(true);
    expect(compactRun.found).toBe(true);
    expect(noneRun.found).toBe(true);

    expect(noneRun.distanceMeters).toBeCloseTo(fullRun.distanceMeters, 3);
    expect(compactRun.distanceMeters).toBeCloseTo(fullRun.distanceMeters, 3);
    expect(noneRun.edgeIds.length).toBe(0);
    expect(compactRun.edgeIds.length).toBeLessThanOrEqual(fullRun.edgeIds.length);

    // Grid A* with recordingLevel: 'none'
    const grid = { width: 10, height: 10, cells: new Uint8Array(100) };
    const gridNone = astar(grid, { x: 0, y: 0 }, { x: 9, y: 9 }, {
      allowDiagonal: true,
      recordingLevel: 'none',
    });
    expect(gridNone.found).toBe(true);
    expect(gridNone.steps.length).toBe(0);
    expect(gridNone.path.length).toBe(10);
  });

  it('round-trips RoadGraph through typed-array serialization cleanly', () => {
    const midtown = BUNDLED_DATASETS[1];
    const original = buildRoadGraph(midtown.roads, midtown.turnRestrictions);
    const serialized = serializeRoadGraph(original, true);
    const restored = deserializeRoadGraph(serialized);

    expect(restored.nodeCount).toBe(original.nodeCount);
    expect(restored.edgeCount).toBe(original.edgeCount);
    expect(restored.componentCount).toBe(original.componentCount);
    expect(Array.from(restored.osmNodeIds)).toEqual(Array.from(original.osmNodeIds));
    expect(restored.prohibitedTurns.size).toBe(original.prohibitedTurns.size);
    expect(restored.edgeGeometries.length).toBe(original.edgeGeometries.length);
  });

  it('caches datasets with versioned keys, LRU eviction, and deletion', async () => {
    // Cap at 2 entries to test LRU eviction deterministically
    const cache = new DatasetCacheManager(50 * 1024 * 1024, 2);
    const ds0 = BUNDLED_DATASETS[0];
    const ds1 = BUNDLED_DATASETS[1];

    const g0 = buildRoadGraph(ds0.roads, ds0.turnRestrictions);
    const grid0 = rasterizeRoadsToGrid(ds0.roads, ds0.bounds, 60, 1);
    const g1 = buildRoadGraph(ds1.roads, ds1.turnRestrictions);
    const grid1 = rasterizeRoadsToGrid(ds1.roads, ds1.bounds, 60, 1);

    const k1 = buildDatasetCacheKey({ bounds: ds0.bounds, providerId: 'overpass', profile: 'driving' });
    const k2 = buildDatasetCacheKey({ bounds: ds1.bounds, providerId: 'overpass', profile: 'driving' });
    const k3 = buildDatasetCacheKey({ bounds: ds0.bounds, providerId: 'bundled', profile: 'walking' });

    await cache.putNetwork(k1, 'D1', 'overpass', ds0.bounds, ds0.roads, [], g0, grid0);
    await new Promise((r) => setTimeout(r, 5));
    await cache.putNetwork(k2, 'D2', 'overpass', ds1.bounds, ds1.roads, ds1.turnRestrictions, g1, grid1);

    // Touch k1 so k2 becomes least-recently-used
    await new Promise((r) => setTimeout(r, 5));
    const hit1 = await cache.getNetwork(k1);
    expect(hit1).not.toBeNull();
    expect(hit1!.graph.nodeCount).toBe(g0.nodeCount);

    await new Promise((r) => setTimeout(r, 5));
    await cache.putNetwork(k3, 'D3', 'bundled', ds0.bounds, ds0.roads, [], g0, grid0);

    const list = await cache.listDatasets();
    expect(list.length).toBe(2);
    expect(list.map((m) => m.key)).not.toContain(k2);

    await cache.deleteDataset(k1);
    expect(await cache.getNetwork(k1)).toBeNull();
  });

  it('handles worker BUILD_NETWORK, RUN_GRAPH_SEARCH, and immediate cancellation + respawn', async () => {
    let terminatedCount = 0;
    let workerInstanceCount = 0;

    class MockWorker {
      public onmessage: ((ev: MessageEvent<WorkerResponse>) => void) | null = null;
      public onerror: ((ev: ErrorEvent) => void) | null = null;
      private cachedGraph: ReturnType<typeof buildRoadGraph> | null = null;
      private delayTimer: ReturnType<typeof setTimeout> | null = null;

      constructor() {
        workerInstanceCount++;
      }

      postMessage(msg: WorkerRequest) {
        if (msg.type === 'BUILD_NETWORK') {
          this.onmessage?.({
            data: { type: 'PROGRESS', requestId: msg.requestId, phase: 'building_graph', percent: 50 },
          } as MessageEvent<WorkerResponse>);

          const graph = buildRoadGraph(msg.roads, msg.turnRestrictions);
          const gridData = rasterizeRoadsToGrid(msg.roads, msg.bounds, 60, 1);
          this.cachedGraph = graph;

          this.onmessage?.({
            data: {
              type: 'BUILD_NETWORK_RESULT',
              requestId: msg.requestId,
              graphId: msg.graphId,
              graph: serializeRoadGraph(graph, true),
              gridData,
            },
          } as MessageEvent<WorkerResponse>);
        } else if (msg.type === 'SET_GRAPH') {
          this.cachedGraph = deserializeRoadGraph(msg.graph);
          this.onmessage?.({
            data: { type: 'SET_GRAPH_OK', requestId: msg.requestId, graphId: msg.graphId },
          } as MessageEvent<WorkerResponse>);
        } else if (msg.type === 'RUN_GRAPH_SEARCH') {
          this.delayTimer = setTimeout(() => {
            if (!this.cachedGraph) return;
            const run = runGraphAStar(
              this.cachedGraph,
              msg.startNode,
              msg.endNode,
              msg.costMode,
              msg.profile,
              msg.recordingLevel
            );
            this.onmessage?.({
              data: { type: 'GRAPH_SEARCH_RESULT', requestId: msg.requestId, run },
            } as MessageEvent<WorkerResponse>);
          }, 25);
        }
      }

      terminate() {
        terminatedCount++;
        if (this.delayTimer) clearTimeout(this.delayTimer);
      }
    }

    const origWorker = globalThis.Worker;
    globalThis.Worker = MockWorker as unknown as typeof Worker;

    try {
      const client = new ComputeWorkerClient(() => new MockWorker() as unknown as Worker);
      const ds = BUNDLED_DATASETS[0];
      const progressEvents: number[] = [];

      const { graph } = await client.buildNetwork('g1', ds.roads, ds.turnRestrictions, ds.bounds, {
        onProgress: (_phase, pct) => progressEvents.push(pct),
      });
      expect(progressEvents).toEqual([50]);
      expect(graph.nodeCount).toBeGreaterThan(0);

      // Cancel mid-flight search
      let capturedReqId = '';
      const cancelledPromise = client.runGraphSearch(
        'g1',
        graph,
        'astar',
        0,
        5,
        'shortest',
        'driving',
        'full',
        (id) => {
          capturedReqId = id;
        }
      );
      client.cancelRequest(capturedReqId);
      await expect(cancelledPromise).rejects.toBeInstanceOf(WorkerCancelledError);
      expect(terminatedCount).toBe(1);

      // Subsequent search respawns worker and re-hydrates graph seamlessly
      const run = await client.runGraphSearch('g1', graph, 'astar', 0, 5, 'shortest', 'driving', 'full');
      expect(run.found).toBe(true);
      expect(workerInstanceCount).toBe(2);
      client.dispose();
    } finally {
      globalThis.Worker = origWorker;
    }
  });

  it('validates bundled offline datasets support multi-component and turn-restriction scenarios', () => {
    const paris = BUNDLED_DATASETS[0];
    const parisGraph = buildRoadGraph(paris.roads, paris.turnRestrictions);
    expect(parisGraph.componentCount).toBe(2);

    const midtown = BUNDLED_DATASETS[1];
    const midtownGraph = buildRoadGraph(midtown.roads, midtown.turnRestrictions);
    expect(midtownGraph.prohibitedTurns.size).toBeGreaterThan(0);
  });
});
