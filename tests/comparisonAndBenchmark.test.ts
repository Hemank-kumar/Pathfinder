import { describe, expect, it } from 'vitest';
import {
  compareRoadAlgorithms,
  estimateFrontierPeakFromEvents,
  pickDeterministicReachablePair,
  validateComparisonFairness,
} from '@/domain/comparison/comparisonEngine';
import {
  benchmarkReportToCSV,
  benchmarkReportToJSON,
  buildSyntheticRoadNetwork,
  runRoadBenchmarkSuite,
} from '@/domain/benchmark/benchmarkEngine';
import { buildRoadGraph } from '@/lib/data/buildGraph';
import { computeWorkerClient } from '@/infrastructure/workers/workerClient';

describe('Phase 5 Comparison Engine', () => {
  const { ways } = buildSyntheticRoadNetwork(10, 10, 505);
  const graph = buildRoadGraph(ways);

  it('flags mixed weighted vs unweighted algorithm comparisons as having objective mismatch', () => {
    const fair = validateComparisonFairness(['astar', 'dijkstra', 'bidirectional_dijkstra'], 'shortest');
    expect(fair.isFair).toBe(true);
    expect(fair.hasObjectiveMismatch).toBe(false);
    expect(fair.warnings).toHaveLength(0);

    const mixed = validateComparisonFairness(['astar', 'bfs'], 'fastest');
    expect(mixed.isFair).toBe(false);
    expect(mixed.hasObjectiveMismatch).toBe(true);
    expect(mixed.warnings.some((w) => w.includes('Mixed objective'))).toBe(true);
  });

  it('computes identical optimal costs and 0% optimality gap for optimal weighted algorithms', () => {
    const pair = pickDeterministicReachablePair(graph, 'driving', 77);
    expect(pair).not.toBeNull();
    if (!pair) return;

    const suite = compareRoadAlgorithms(
      graph,
      ['astar', 'dijkstra', 'bidirectional_dijkstra', 'weighted_astar', 'bfs'],
      pair.startNode,
      pair.endNode,
      'shortest',
      'driving',
      'full'
    );

    expect(suite.fairness.hasObjectiveMismatch).toBe(true);
    expect(suite.entries).toHaveLength(5);

    const astarEntry = suite.entries.find((e) => e.algorithm === 'astar')!;
    const dijEntry = suite.entries.find((e) => e.algorithm === 'dijkstra')!;
    const biDijEntry = suite.entries.find((e) => e.algorithm === 'bidirectional_dijkstra')!;
    const wastarEntry = suite.entries.find((e) => e.algorithm === 'weighted_astar')!;

    expect(astarEntry.optimalityGapPercent).toBe(0);
    expect(dijEntry.optimalityGapPercent).toBe(0);
    expect(biDijEntry.optimalityGapPercent).toBe(0);
    expect(wastarEntry.optimalityGapPercent).toBeGreaterThanOrEqual(0);
    expect(estimateFrontierPeakFromEvents(astarEntry.run, 'full')).not.toBeNull();
    expect(estimateFrontierPeakFromEvents(astarEntry.run, 'none')).toBeNull();
  });
});

describe('Phase 5 Benchmark Engine & Exporters', () => {
  it('runs deterministic seeded benchmarks with zero-recording mode and produces valid CSV/JSON', async () => {
    const report = await computeWorkerClient.runBenchmark({
      datasetId: 'synthetic_small',
      algorithms: ['astar', 'dijkstra', 'weighted_astar'],
      costMode: 'fastest',
      profile: 'driving',
      recordingLevel: 'none',
      seed: 1234,
      pairsCount: 3,
      repetitions: 2,
      warmupIterations: 1,
    });

    expect(report.pairCountEvaluated).toBe(3);
    expect(report.results).toHaveLength(3);
    for (const row of report.results) {
      expect(row.sampleCount).toBe(6);
      expect(row.successRatePercent).toBe(100);
      expect(row.medianEventCount).toBe(0); // recordingLevel === 'none'
      expect(row.p95Ms).toBeGreaterThanOrEqual(row.medianMs);
    }

    const csv = benchmarkReportToCSV(report);
    const lines = csv.trim().split('\n');
    expect(lines).toHaveLength(4); // header + 3 algos
    expect(lines[0]).toContain('medianOptimalityGapPercent');

    const parsedJson = JSON.parse(benchmarkReportToJSON(report));
    expect(parsedJson.datasetName).toBe(report.datasetName);
    expect(parsedJson.config.seed).toBe(1234);
  });

  it('produces identical node/edge metrics deterministically for the same seed', () => {
    const cfg = {
      datasetId: 'paris-central-bundled',
      algorithms: ['astar', 'dijkstra'] as ['astar', 'dijkstra'],
      costMode: 'shortest' as const,
      profile: 'driving' as const,
      recordingLevel: 'none' as const,
      seed: 99,
      pairsCount: 3,
      repetitions: 1,
      warmupIterations: 0,
    };
    const r1 = runRoadBenchmarkSuite(cfg);
    const r2 = runRoadBenchmarkSuite(cfg);

    expect(r1.results[0].medianVisitedNodes).toBe(r2.results[0].medianVisitedNodes);
    expect(r1.results[0].medianDistanceMeters).toBe(r2.results[0].medianDistanceMeters);
    expect(r1.results[1].medianOptimalityGapPercent).toBe(0);
  });
});
