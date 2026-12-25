import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  areEndpointsInsideBounds,
  evaluatePostBoxLoad,
  isCoordInsideBounds,
  validateBoxBounds,
} from '@/domain/routing/boxOrchestration';
import { datasetCache } from '@/infrastructure/cache/datasetCache';
import { useSimStore } from '@/store/useSimStore';

describe('Task 3 — Custom-Box Orchestration & Validation', () => {
  const validBounds = { south: 48.850, west: 2.340, north: 48.856, east: 2.348 };
  const sampleRoads = [
    {
      id: 1,
      type: 'primary',
      name: 'Rue de Rivoli',
      points: [
        [48.852, 2.342],
        [48.854, 2.345],
      ],
      nodeIds: [11, 12],
    },
    {
      id: 2,
      type: 'secondary',
      name: 'Boulevard Sébastopol',
      points: [
        [48.854, 2.345],
        [48.855, 2.347],
      ],
      nodeIds: [12, 13],
    },
  ];

  beforeEach(() => {
    useSimStore.getState().resetSimulation();
    useSimStore.setState({
      bounds: null,
      roadGraph: null,
      travelProfile: 'driving',
      fullSweepMode: false,
      errorMessage: null,
      toastMessage: null,
      lastFailedBounds: null,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('validateBoxBounds rejects tiny, invalid, and oversized boxes with clear measurements', () => {
    const tiny = validateBoxBounds({ south: 48.85, west: 2.34, north: 48.85005, east: 2.34005 });
    expect(tiny.valid).toBe(false);
    expect(tiny.reason).toContain('0.00005°');
    expect(tiny.reason).toContain('0.00015°');

    const huge = validateBoxBounds({ south: 48.0, west: 2.0, north: 49.0, east: 3.0 });
    expect(huge.valid).toBe(false);
    expect(huge.reason).toContain('1,200');

    const ok = validateBoxBounds(validBounds);
    expect(ok.valid).toBe(true);
    expect(ok.areaKm2).toBeGreaterThan(0);
  });

  it('isCoordInsideBounds, areEndpointsInsideBounds, and evaluatePostBoxLoad govern auto-run cleanly', () => {
    const insidePt = { lat: 48.853, lng: 2.344 };
    const outsidePt = { lat: 48.870, lng: 2.380 };

    expect(isCoordInsideBounds(insidePt, validBounds)).toBe(true);
    expect(isCoordInsideBounds(outsidePt, validBounds)).toBe(false);
    expect(areEndpointsInsideBounds(insidePt, { lat: 48.855, lng: 2.346 }, validBounds)).toBe(true);
    expect(areEndpointsInsideBounds(insidePt, outsidePt, validBounds)).toBe(false);

    const ready = evaluatePostBoxLoad({
      fetchOk: true,
      graphNodeCount: 3,
      startCoord: insidePt,
      endCoord: { lat: 48.855, lng: 2.346 },
      startNodeId: 0,
      endNodeId: 2,
      bounds: validBounds,
      fullSweepMode: false,
    });
    expect(ready.autoRun).toBe(true);

    const missing = evaluatePostBoxLoad({
      fetchOk: true,
      graphNodeCount: 3,
      startCoord: null,
      endCoord: null,
      startNodeId: null,
      endNodeId: null,
      bounds: validBounds,
      fullSweepMode: false,
    });
    expect(missing.autoRun).toBe(false);
    expect(missing.hint).toContain('place Start and End inside');
  });

  it('fetchRoadsForBounds handles tiny/large rejections, empty graphs, and Overpass failures + retry', async () => {
    // 1. Tiny box rejected before network call
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const tinyOk = await useSimStore
      .getState()
      .fetchRoadsForBounds({ south: 48.85, west: 2.34, north: 48.85004, east: 2.34004 });
    expect(tinyOk).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();

    // 2. Empty roads response sets actionable error
    vi.spyOn(datasetCache, 'getNetwork').mockResolvedValue(null);
    vi.spyOn(datasetCache, 'putNetwork').mockResolvedValue({
      key: 'k',
      label: 'mock',
      providerId: 'overpass',
      bounds: validBounds,
      nodeCount: 3,
      edgeCount: 4,
      componentCount: 1,
      roadCount: 2,
      byteSize: 1024,
      createdAt: Date.now(),
      lastAccessedAt: Date.now(),
      expiresAt: Date.now() + 60_000,
      source: 'osm',
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({ success: true, roads: [], turnRestrictions: [] }),
      }))
    );
    const emptyOk = await useSimStore.getState().fetchRoadsForBounds(validBounds);
    expect(emptyOk).toBe(false);
    expect(useSimStore.getState().errorMessage).toContain('No drivable or walkable OSM streets');

    // 3. Overpass 502 error captured cleanly, and retryLastRoadFetch recovers on 200
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce({
          ok: false,
          status: 502,
          json: async () => ({ error: 'Overpass gateway overloaded' }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({ success: true, roads: sampleRoads, turnRestrictions: [] }),
        })
    );

    const failOk = await useSimStore.getState().fetchRoadsForBounds(validBounds);
    expect(failOk).toBe(false);
    expect(useSimStore.getState().errorMessage).toContain('Overpass gateway overloaded');
    expect(useSimStore.getState().loadStage).toBe('error');

    const retryOk = await useSimStore.getState().retryLastRoadFetch();
    expect(retryOk).toBe(true);
    expect(useSimStore.getState().loadStage).toBe('ready');
    expect(useSimStore.getState().roadGraph?.nodeCount).toBe(3);
  });

  it('exploreCurrentBox preserves endpoints, snaps outside endpoints when invoked, and auto-runs search', async () => {
    vi.spyOn(datasetCache, 'getNetwork').mockResolvedValue(null);
    vi.spyOn(datasetCache, 'putNetwork').mockResolvedValue({
      key: 'k',
      label: 'mock',
      providerId: 'overpass',
      bounds: validBounds,
      nodeCount: 3,
      edgeCount: 4,
      componentCount: 1,
      roadCount: 2,
      byteSize: 1024,
      createdAt: Date.now(),
      lastAccessedAt: Date.now(),
      expiresAt: Date.now() + 60_000,
      source: 'osm',
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({ success: true, roads: sampleRoads, turnRestrictions: [] }),
      }))
    );

    useSimStore.setState({
      bounds: validBounds,
      startCoord: { lat: 48.880, lng: 2.380 }, // outside box
      endCoord: { lat: 48.855, lng: 2.347 },   // inside box
    });

    const ran = await useSimStore.getState().exploreCurrentBox();
    expect(ran).toBe(true);
    const st = useSimStore.getState();
    expect(st.startNodeId).not.toBeNull();
    expect(st.endNodeId).not.toBeNull();
    expect(st.graphRun?.found).toBe(true);
  });
});
