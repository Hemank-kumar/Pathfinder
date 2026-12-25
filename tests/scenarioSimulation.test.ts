import { describe, expect, it } from 'vitest';
import { RoadWay } from '@/domain/types';
import { buildRoadGraph } from '@/lib/data/buildGraph';
import {
  applyScheduledEventsUpToTime,
  compareFullVsIncrementalReplanning,
  createEmptyScenarioOverlay,
  generateRandomTrafficScenario,
  runDijkstraWithOverlay,
  withClosedEdges,
  withEdgeSpeedMultipliers,
  withReopenedEdges,
} from '@/domain/scenario/scenarioEngine';
import { runGraphDijkstra } from '@/lib/algorithms/graphVersions';

function makeGridWays(): RoadWay[] {
  const ways: RoadWay[] = [];
  let wid = 1;
  for (let r = 0; r < 3; r++) {
    ways.push({
      id: wid++,
      name: `St ${r}`,
      type: r === 0 ? 'primary' : 'residential',
      maxspeed: r === 0 ? 15 : 8,
      oneway: 'no',
      points: [
        [28.6 + r * 0.001, 77.2],
        [28.6 + r * 0.001, 77.201],
        [28.6 + r * 0.001, 77.202],
      ],
      nodeIds: [100 + r * 10, 100 + r * 10 + 1, 100 + r * 10 + 2],
    });
  }
  for (let c = 0; c < 3; c++) {
    ways.push({
      id: wid++,
      name: `Ave ${c}`,
      type: 'secondary',
      maxspeed: 12,
      oneway: 'no',
      points: [
        [28.6, 77.2 + c * 0.001],
        [28.601, 77.2 + c * 0.001],
        [28.602, 77.2 + c * 0.001],
      ],
      nodeIds: [100 + c, 110 + c, 120 + c],
    });
  }
  return ways;
}

describe('Phase 4 Scenario Simulation Engine', () => {
  const graph = buildRoadGraph(makeGridWays());
  const startNode = 0;
  const endNode = graph.nodeCount - 1;

  it('produces deterministic simulated overlays for identical seeds and keeps base RoadGraph immutable', () => {
    const originalSpeeds = Array.from(graph.edgeSpeeds);
    const s1 = generateRandomTrafficScenario(graph, 4242, {
      closureRatio: 0.1,
      congestionRatio: 0.25,
      includeScheduledEvents: true,
    });
    const s2 = generateRandomTrafficScenario(graph, 4242, {
      closureRatio: 0.1,
      congestionRatio: 0.25,
      includeScheduledEvents: true,
    });

    expect(s1.isSimulated).toBe(true);
    expect(Array.from(s1.closedEdges)).toEqual(Array.from(s2.closedEdges));
    expect(Array.from(s1.edgeSpeedMultipliers.entries())).toEqual(
      Array.from(s2.edgeSpeedMultipliers.entries())
    );
    expect(Array.from(graph.edgeSpeeds)).toEqual(originalSpeeds);
  });

  it('applies closures, speed congestion, reopenings, and scheduled events immutably', () => {
    const baseRun = runGraphDijkstra(graph, startNode, endNode, 'fastest', 'driving', 'none');
    expect(baseRun.found).toBe(true);
    const keyEdge = baseRun.pathEdges[0];

    const empty = createEmptyScenarioOverlay('s1', 'Test Scenario', 1);
    const congested = withEdgeSpeedMultipliers(empty, [{ edgeId: keyEdge, multiplier: 0.2 }]);
    const congestedRun = runDijkstraWithOverlay(
      graph,
      startNode,
      endNode,
      congested,
      'fastest',
      'driving',
      'none'
    );
    expect(congestedRun.found).toBe(true);
    expect(congestedRun.travelTimeSeconds).toBeGreaterThanOrEqual(baseRun.travelTimeSeconds);

    const closed = withClosedEdges(empty, [keyEdge]);
    const detourRun = runDijkstraWithOverlay(
      graph,
      startNode,
      endNode,
      closed,
      'shortest',
      'driving',
      'none'
    );
    expect(detourRun.found).toBe(true);
    expect(Array.from(detourRun.pathEdges)).not.toContain(keyEdge);

    const reopened = withReopenedEdges(closed, [keyEdge]);
    expect(reopened.closedEdges.has(keyEdge)).toBe(false);

    // Scheduled event timeline evaluation
    const withSchedule = {
      ...empty,
      scheduledEvents: [
        { id: 'e1', atSeconds: 30, type: 'close_road' as const, edgeIds: [keyEdge] },
        { id: 'e2', atSeconds: 90, type: 'reopen_road' as const, edgeIds: [keyEdge] },
      ],
    };
    expect(applyScheduledEventsUpToTime(withSchedule, 10).closedEdges.has(keyEdge)).toBe(false);
    expect(applyScheduledEventsUpToTime(withSchedule, 45).closedEdges.has(keyEdge)).toBe(true);
    expect(applyScheduledEventsUpToTime(withSchedule, 100).closedEdges.has(keyEdge)).toBe(false);
  });

  it('compares full recompute against LPA* and D* Lite with identical optimal costs', () => {
    const initialOverlay = createEmptyScenarioOverlay('init', 'Baseline', 10);
    const baseRun = runDijkstraWithOverlay(
      graph,
      startNode,
      endNode,
      initialOverlay,
      'fastest',
      'driving',
      'none'
    );
    const targetEdge = baseRun.pathEdges[0];
    const updatedOverlay = withClosedEdges(initialOverlay, [targetEdge]);

    const cmp = compareFullVsIncrementalReplanning(
      graph,
      startNode,
      endNode,
      initialOverlay,
      updatedOverlay,
      'shortest',
      'driving',
      'compact'
    );

    expect(cmp.isSimulated).toBe(true);
    expect(cmp.changedEdgeIds).toContain(targetEdge);
    expect(cmp.fullRecompute.run.found).toBe(true);
    expect(cmp.lpaStar.run.found).toBe(true);
    expect(cmp.dStarLite.run.found).toBe(true);

    expect(cmp.lpaStar.run.distanceMeters).toBeCloseTo(cmp.fullRecompute.run.distanceMeters, 2);
    expect(cmp.dStarLite.run.distanceMeters).toBeCloseTo(cmp.fullRecompute.run.distanceMeters, 2);
  });
});
