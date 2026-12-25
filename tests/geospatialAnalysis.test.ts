import { describe, expect, it } from 'vitest';
import {
  MAX_EXACT_TSP_STOPS,
  MAX_MATRIX_NODES,
  computeAlternativeRoutes,
  computeDistanceTimeMatrix,
  computeMultiWaypointRoute,
  computeNetworkStatistics,
  computeReachabilityIsochrones,
  solveTSPExperiment,
} from '@/domain/analysis/geospatialAnalysis';
import { BUNDLED_DATASETS } from '@/infrastructure/datasets/bundledDatasets';
import { computeWorkerClient } from '@/infrastructure/workers/workerClient';
import { buildRoadGraph } from '@/lib/data/buildGraph';

describe('Phase 7 Geospatial Analysis & Optimization Engine', () => {
  const paris = BUNDLED_DATASETS[0];
  const graph = buildRoadGraph(paris.roads, paris.turnRestrictions);

  it('computes accurate multi-component & highway topology statistics', () => {
    const stats = computeNetworkStatistics(graph);
    expect(stats.nodeCount).toBe(graph.nodeCount);
    expect(stats.edgeCount).toBe(graph.edgeCount);
    expect(stats.componentCount).toBeGreaterThanOrEqual(2); // Paris bundled dataset includes isolated island
    expect(stats.totalLengthKm).toBeGreaterThan(0);
    expect(stats.highwayBreakdown.length).toBeGreaterThan(0);
  });

  it('computes multi-waypoint routes and loopless alternative routes with overlap %', () => {
    const stops = [0, 12, 40];
    const multi = computeMultiWaypointRoute(graph, stops, 'fastest', 'driving');
    expect(multi.found).toBe(true);
    expect(multi.legs).toHaveLength(2);
    expect(multi.pathNodes[0]).toBe(stops[0]);
    expect(multi.pathNodes[multi.pathNodes.length - 1]).toBe(stops[2]);

    const alts = computeAlternativeRoutes(graph, 0, 40, 3, 'shortest', 'driving');
    expect(alts.found).toBe(true);
    expect(alts.routes.length).toBe(3);
    expect(alts.routes[0].overlapPercentWithPrimary).toBe(100);
    expect(alts.routes[1].distanceMeters).toBeGreaterThanOrEqual(alts.routes[0].distanceMeters - 1e-6);
  });

  it('computes bounded OD matrices and monotonic isochrone coverage tiers', () => {
    const nodes = [0, 10, 20, 30];
    const matrix = computeDistanceTimeMatrix(graph, nodes, 'driving', 'fastest');
    expect(matrix.distanceMeters).toHaveLength(4);
    for (let i = 0; i < 4; i++) {
      expect(matrix.distanceMeters[i][i]).toBe(0);
      expect(matrix.reachable[i][i]).toBe(true);
    }

    expect(() =>
      computeDistanceTimeMatrix(
        graph,
        Array.from({ length: MAX_MATRIX_NODES + 1 }, (_, i) => i),
        'driving',
        'shortest'
      )
    ).toThrow(/OD Matrix supports/i);

    const iso = computeReachabilityIsochrones(graph, 0, [30, 90, 240], 'time', 'driving');
    expect(iso.reachableCountsByBucket[0]).toBeGreaterThanOrEqual(1);
    expect(iso.reachableCountsByBucket[1]).toBeGreaterThanOrEqual(iso.reachableCountsByBucket[0]);
    expect(iso.reachableCountsByBucket[2]).toBeGreaterThanOrEqual(iso.reachableCountsByBucket[1]);
  });

  it('solves exact Held-Karp <= Heuristic 2-Opt TSP and enforces exact size caps', async () => {
    const stops = [0, 5, 16, 28, 42];
    const exact = solveTSPExperiment(graph, stops, 'held_karp', true, 'shortest', 'driving');
    const heur = solveTSPExperiment(
      graph,
      stops,
      'nearest_neighbor_2opt',
      true,
      'shortest',
      'driving'
    );

    expect(exact.isExact).toBe(true);
    expect(heur.isExact).toBe(false);
    expect(exact.found).toBe(true);
    expect(heur.found).toBe(true);
    expect(exact.orderedStops[0]).toBe(stops[0]);
    expect(exact.orderedStops[exact.orderedStops.length - 1]).toBe(stops[0]);
    // Exact Held-Karp optimum must never be worse than 2-opt heuristic
    expect(exact.totalDistanceMeters).toBeLessThanOrEqual(heur.totalDistanceMeters + 1e-4);

    // Worker analysis dispatch fallback works in Node too
    const workerRes = await computeWorkerClient.runAnalysis('paris', graph, {
      kind: 'tsp',
      stops,
      method: 'held_karp',
      roundTrip: true,
      mode: 'shortest',
      profile: 'driving',
    });
    expect(workerRes.kind).toBe('tsp');
    if (workerRes.kind === 'tsp') {
      expect(workerRes.result.totalDistanceMeters).toBeCloseTo(exact.totalDistanceMeters, 2);
    }

    expect(() =>
      solveTSPExperiment(
        graph,
        Array.from({ length: MAX_EXACT_TSP_STOPS + 1 }, (_, i) => i),
        'held_karp',
        true
      )
    ).toThrow(/supports 2 to 10 stops/i);
  });
});
