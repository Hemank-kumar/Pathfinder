import { create } from 'zustand';
import {
  ExplorationDirection,
  ExplorationMode,
  JobLifecycleState,
  LatLng,
  MapBounds,
  PlaybackDurationPreset,
  RawTurnRestriction,
  RecordingLevel,
  RoadWay,
  RoutingObjective,
  SnapMetadata,
  ThemeMode,
  TravelProfile,
} from '@/domain/types';
import { getEdgeHighwayType } from '@/lib/data/buildGraph';
import { isDirectionSupported } from '@/domain/routing/directionSupport';
import { AlgorithmId, AlgorithmOptions, Point, Step } from '@/lib/algorithms/types';
import { GridMatrixData } from '@/lib/data/rasterize';
import { computeBBoxDimensionsMeters, createBBoxFromCenter } from '@/lib/data/geo';
import {
  MAX_BOX_AREA_KM2,
  computeEnlargedBounds,
  computeGenerousCorridorBounds,
  doesRouteTouchGraphBoundary,
  evaluatePostBoxLoad,
  isCoordInsideBounds,
  validateBoxBounds,
} from '@/domain/routing/boxOrchestration';
import { computeAutoPlaybackPlan } from '@/lib/viz/playbackTiming';
import { RoadGraph } from '@/lib/data/buildGraph';
import {
  EdgeInspection,
  NodeInspection,
  SnapResult,
  SpatialIndex,
  inspectEdge,
  inspectNode,
} from '@/lib/data/graphSnapping';
import {
  GraphRun,
  GraphCostMode,
  GraphAlgorithmId,
  runGraphAlgorithm,
} from '@/lib/algorithms/graphVersions';
import {
  buildDatasetCacheKey,
  datasetCache,
} from '@/infrastructure/cache/datasetCache';
import { BundledDataset } from '@/infrastructure/datasets/bundledDatasets';
import {
  WorkerCancelledError,
  computeWorkerClient,
} from '@/infrastructure/workers/workerClient';

export type { MapBounds, LatLng, TravelProfile, JobLifecycleState };

export interface SimulationResult {
  steps: Step[];
  path: Point[];
  visitedCount: number;
  pathLength: number;
  runtimeMs: number;
  realDistanceKm: number;
}

export type FinalPath =
  | {
      kind: 'grid';
      points: Point[];
      realDistanceMeters: number;
      cellCount: number;
    }
  | {
      kind: 'road';
      pathEdges: Int32Array;
      realDistanceMeters: number;
      edgeCount: number;
      estimatedTimeSec: number;
    };

interface SimState {
  // Mode selection: Raster Grid vs Real Road Network
  viewMode: 'grid' | 'road_network';
  setViewMode: (mode: 'grid' | 'road_network') => void;

  // Explicit job lifecycle state
  jobLifecycle: JobLifecycleState;
  setJobLifecycle: (lifecycle: JobLifecycleState) => void;

  // Persistent Final Path Layer
  finalPath: FinalPath | null;
  setFinalPath: (path: FinalPath | null) => void;
  showFinalPath: boolean;
  setShowFinalPath: (show: boolean) => void;
  finalPathProgress: number; // 0.0 to 1.0
  setFinalPathProgress: (progress: number) => void;
  noPathFoundReason: string | null;
  setNoPathFoundReason: (reason: string | null) => void;

  // Map viewport & animation target
  center: [number, number];
  zoom: number;
  flyToTarget: { lat: number; lng: number; zoom?: number } | null;
  setFlyToTarget: (target: { lat: number; lng: number; zoom?: number } | null) => void;
  setViewport: (center: [number, number], zoom: number) => void;

  // Selected Area & Box Load Orchestration
  bounds: MapBounds | null;
  setBounds: (bounds: MapBounds | null) => void;
  isDrawingBox: boolean;
  boxStartCoord: LatLng | null;
  setIsDrawingBox: (drawing: boolean) => void;
  setBoxStartCoord: (coord: LatLng | null) => void;
  expandBounds: (factor?: number) => Promise<boolean>;
  fitBoundsToEndpoints: () => Promise<boolean>;
  streetExplorationOnly: boolean;
  setStreetExplorationOnly: (enabled: boolean) => void;
  loadStage: 'idle' | 'querying_overpass' | 'building_graph' | 'caching_extract' | 'ready' | 'error';
  loadStageDetail: string | null;
  lastFailedBounds: MapBounds | null;
  lastFailedPreserveEndpoints: boolean;
  retryLastRoadFetch: () => Promise<boolean>;
  snapEndpointsIntoBox: () => number;
  exploreCurrentBox: () => Promise<boolean>;
  compareOnCurrentBox: () => Promise<boolean>;
  restoreLastBoxFromCache: () => Promise<boolean>;

  // Road network & raster grid
  gridData: GridMatrixData | null;
  setGridData: (grid: GridMatrixData | null) => void;
  roadGraph: RoadGraph | null;
  activeGraphId: string | null;
  spatialIndex: SpatialIndex | null;
  fetchRoadsForBounds: (
    bounds: MapBounds,
    options?: { preserveEndpoints?: boolean }
  ) => Promise<boolean>;
  loadBundledDataset: (dataset: BundledDataset) => Promise<boolean>;
  loadCachedDataset: (cacheKey: string) => Promise<boolean>;
  cancelRoadFetch: () => void;
  cancelComputation: () => void;
  recordingLevel: RecordingLevel;
  setRecordingLevel: (level: RecordingLevel) => void;

  // Graph inspection
  inspectedNode: NodeInspection | null;
  inspectedEdge: EdgeInspection | null;
  inspectNearestAt: (coord: LatLng) => void;
  clearInspection: () => void;

  // Start & End markers
  placementTarget: 'auto' | 'start' | 'end';
  setPlacementTarget: (target: 'auto' | 'start' | 'end') => void;
  startCoord: LatLng | null;
  endCoord: LatLng | null;
  startPoint: Point | null;
  endPoint: Point | null;
  startNodeId: number | null;
  endNodeId: number | null;
  startSnapInfo: SnapMetadata | null;
  endSnapInfo: SnapMetadata | null;
  setStartCoord: (coord: LatLng | null, pt?: Point | null, nodeId?: number | null) => void;
  setEndCoord: (coord: LatLng | null, pt?: Point | null, nodeId?: number | null) => void;
  snapAndSetStartCoord: (coord: LatLng) => SnapResult | null;
  snapAndSetEndCoord: (coord: LatLng) => SnapResult | null;

  // Algorithm configuration
  algorithm: AlgorithmId;
  algorithmOptions: AlgorithmOptions;
  setAlgorithm: (algo: AlgorithmId) => void;
  setAlgorithmOptions: (opts: Partial<AlgorithmOptions>) => void;
  costMode: GraphCostMode;
  routingObjective: RoutingObjective;
  setCostMode: (mode: GraphCostMode) => void;
  setRoutingObjective: (obj: RoutingObjective) => void;
  travelProfile: TravelProfile;
  setTravelProfile: (profile: TravelProfile) => void;
  explorationMode: ExplorationMode;
  setExplorationMode: (mode: ExplorationMode) => void;
  extendedExplorationPercent: number;
  setExtendedExplorationPercent: (pct: number) => void;
  fullSweepMode: boolean;
  setFullSweepMode: (enabled: boolean) => void;
  fullSweepVariant: 'full_bfs' | 'full_dfs';
  setFullSweepVariant: (variant: 'full_bfs' | 'full_dfs') => void;
  sweepAutoCompactNote: string | null;
  explorationDirection: ExplorationDirection;
  setExplorationDirection: (dir: ExplorationDirection) => void;
  restoreDirectionPreference: () => void;

  // Alternatives & visualization configuration
  alternativeCount: number;
  setAlternativeCount: (count: number) => void;
  diversityFilter: boolean;
  setDiversityFilter: (enabled: boolean) => void;
  selectedAlternativeIndex: number;
  setSelectedAlternativeIndex: (index: number) => void;
  isolateSelectedAlternative: boolean;
  setIsolateSelectedAlternative: (isolate: boolean) => void;
  exploredOpacity: number;
  setExploredOpacity: (opacity: number) => void;
  showExploredRoads: boolean;
  setShowExploredRoads: (show: boolean) => void;
  showAlternativeRoutes: boolean;
  setShowAlternativeRoutes: (show: boolean) => void;

  // Elapsed-time playback controls & telemetry
  durationPreset: PlaybackDurationPreset;
  setDurationPreset: (preset: PlaybackDurationPreset) => void;
  customDurationSec: number;
  setCustomDurationSec: (sec: number) => void;
  speedMultiplier: number | 'instant';
  setSpeedMultiplier: (mult: number | 'instant') => void;
  networkFetchMs: number;
  graphBuildMs: number;
  liveFps: number;
  setLiveFps: (fps: number) => void;
  retryCountdownSec: number;
  lastRoadWarnings: string[];
  activeRegionLabel: string | null;

  // Compare mode
  compareMode: boolean;
  compareAlgorithm: GraphAlgorithmId;
  setCompareMode: (compare: boolean) => void;
  setCompareAlgorithm: (algo: GraphAlgorithmId) => void;
  compareRun: GraphRun | null;
  setCompareRun: (run: GraphRun | null) => void;
  comparePlaybackIndex: number;
  setComparePlaybackIndex: (idx: number) => void;
  comparePathRevealProgress: number;
  setComparePathRevealProgress: (progress: number) => void;
  elapsedTimeMs: number;
  setElapsedTimeMs: (ms: number) => void;
  compareElapsedTimeMs: number;
  setCompareElapsedTimeMs: (ms: number) => void;
  primaryCompleted: boolean;
  setPrimaryCompleted: (completed: boolean) => void;
  compareCompleted: boolean;
  setCompareCompleted: (completed: boolean) => void;

  // Simulation Status & Speed
  status: 'idle' | 'loading_roads' | 'rasterizing' | 'ready' | 'running' | 'paused' | 'completed';
  setStatus: (status: SimState['status']) => void;
  speed: number;
  setSpeed: (speed: number) => void;

  // Road Graph Playback & Animation
  graphRun: GraphRun | null;
  setGraphRun: (run: GraphRun | null) => void;
  playbackIndex: number;
  setPlaybackIndex: (idx: number) => void;
  isPlaying: boolean;
  setIsPlaying: (playing: boolean) => void;
  eventsPerFrame: number;
  setEventsPerFrame: (events: number) => void;
  isAutoSpeed: boolean;
  setIsAutoSpeed: (auto: boolean) => void;
  pathRevealProgress: number;
  setPathRevealProgress: (progress: number) => void;

  runGraphSearch: () => void;
  skipToResult: () => void;
  stepPlayback: (delta: number) => void;

  // Timeline scrubber & animation steps (Grid mode)
  currentStep: number;
  totalSteps: number;
  setCurrentStep: (step: number) => void;
  setTotalSteps: (total: number) => void;

  // Simulation metrics & recorded path
  simulationResult: SimulationResult | null;
  setSimulationResult: (result: SimulationResult | null) => void;

  // Notification / toast message
  errorMessage: string | null;
  setErrorMessage: (msg: string | null) => void;
  toastMessage: string | null;
  setToastMessage: (msg: string | null) => void;

  // UI State
  sidebarOpen: boolean;
  setSidebarOpen: (open: boolean) => void;
  toggleSidebar: () => void;
  mobileSheetOpen: boolean;
  setMobileSheetOpen: (open: boolean) => void;
  themeMode: ThemeMode;
  darkMode: boolean;
  setThemeMode: (mode: ThemeMode) => void;
  initThemeFromStorage: () => void;
  syncSystemTheme: () => void;
  setDarkMode: (dark: boolean) => void;
  toggleDarkMode: () => void;
  colorBlindPalette: boolean;
  setColorBlindPalette: (cb: boolean) => void;
  toggleColorBlindPalette: () => void;

  // Reset
  resetSimulation: () => void;
}

let latestFetchSeq = 0;
let activeFetchController: AbortController | null = null;
let latestSearchSeq = 0;
let activeWorkerRequestId: string | null = null;

let retryCountdownTimer: ReturnType<typeof setInterval> | null = null;

function startRetryCountdown(
  seconds: number,
  set: (partial: Partial<SimState> | ((s: SimState) => Partial<SimState>)) => void
) {
  if (retryCountdownTimer) {
    clearInterval(retryCountdownTimer);
    retryCountdownTimer = null;
  }
  const initial = Math.max(0, Math.round(seconds));
  set({ retryCountdownSec: initial });
  if (initial <= 0) return;
  retryCountdownTimer = setInterval(() => {
    set((s) => {
      const next = Math.max(0, s.retryCountdownSec - 1);
      if (next <= 0 && retryCountdownTimer) {
        clearInterval(retryCountdownTimer);
        retryCountdownTimer = null;
      }
      return { retryCountdownSec: next };
    });
  }, 1000);
}

function applyGraphSearchResults(
  run: GraphRun,
  compRun: GraphRun | null,
  isAutoSpeed: boolean,
  currentEventsPerFrame: number,
  speedMultiplier: number | 'instant' = 1,
  durationPreset: PlaybackDurationPreset = 'quick_10s'
): Partial<SimState> {
  let finalPath: FinalPath | null = null;
  let noPathFoundReason: string | null = null;

  if (run.found && run.pathEdges.length > 0) {
    finalPath = {
      kind: 'road',
      pathEdges: run.pathEdges,
      realDistanceMeters: run.distanceMeters,
      edgeCount: run.pathEdges.length,
      estimatedTimeSec: run.travelTimeSeconds,
    };
  } else if (!run.found) {
    noPathFoundReason =
      'No valid route exists within this road network extract for the selected profile and turn/one-way restrictions.';
  }

  let eventsPerFrame = currentEventsPerFrame;
  if (isAutoSpeed) {
    const maxEvents = compRun
      ? Math.max(run.edgeIds.length, compRun.edgeIds.length)
      : run.edgeIds.length;
    const hasPath =
      (run.found && run.pathEdges.length > 0) ||
      Boolean(compRun && compRun.found && compRun.pathEdges.length > 0);
    eventsPerFrame = computeAutoPlaybackPlan(maxEvents, hasPath).eventsPerFrame;
  }

  if (run.recordingLevel === 'none' || speedMultiplier === 'instant') {
    return {
      graphRun: run,
      compareRun: compRun,
      finalPath,
      finalPathProgress: 1.0,
      noPathFoundReason,
      toastMessage: noPathFoundReason,
      playbackIndex: run.edgeIds.length,
      comparePlaybackIndex: compRun ? compRun.edgeIds.length : 0,
      pathRevealProgress: 1.0,
      comparePathRevealProgress: 1.0,
      elapsedTimeMs: 0,
      compareElapsedTimeMs: 0,
      primaryCompleted: true,
      compareCompleted: true,
      isPlaying: false,
      status: 'completed',
      jobLifecycle: 'completed',
      selectedAlternativeIndex: 0,
      eventsPerFrame,
    };
  }

  void durationPreset;
  return {
    graphRun: run,
    compareRun: compRun,
    finalPath,
    finalPathProgress: 0,
    noPathFoundReason,
    toastMessage: noPathFoundReason,
    playbackIndex: 0,
    comparePlaybackIndex: 0,
    pathRevealProgress: 0,
    comparePathRevealProgress: 0,
    elapsedTimeMs: 0,
    compareElapsedTimeMs: 0,
    primaryCompleted: false,
    compareCompleted: false,
    isPlaying: true,
    status: 'running',
    jobLifecycle: 'completed',
    selectedAlternativeIndex: 0,
    eventsPerFrame,
  };
}

export const useSimStore = create<SimState>((set, get) => ({
  viewMode: 'road_network',
  setViewMode: (viewMode) =>
    set({ viewMode: get().streetExplorationOnly ? 'road_network' : viewMode }),
  streetExplorationOnly: true,
  setStreetExplorationOnly: (enabled) =>
    set({
      streetExplorationOnly: enabled,
      ...(enabled ? { viewMode: 'road_network' } : {}),
    }),
  loadStage: 'idle',
  loadStageDetail: null,
  lastFailedBounds: null,
  lastFailedPreserveEndpoints: false,

  jobLifecycle: 'idle',
  setJobLifecycle: (jobLifecycle) => set({ jobLifecycle }),

  finalPath: null,
  setFinalPath: (finalPath) => set({ finalPath }),
  showFinalPath: true,
  setShowFinalPath: (showFinalPath) => set({ showFinalPath }),
  finalPathProgress: 0,
  setFinalPathProgress: (finalPathProgress) => set({ finalPathProgress }),
  noPathFoundReason: null,
  setNoPathFoundReason: (noPathFoundReason) => set({ noPathFoundReason }),

  center: [48.8566, 2.3522],
  zoom: 14,
  flyToTarget: null,
  setFlyToTarget: (target) => set({ flyToTarget: target }),
  setViewport: (center, zoom) => set({ center, zoom }),

  bounds: null,
  setBounds: (bounds) => set({ bounds }),
  isDrawingBox: false,
  boxStartCoord: null,
  setIsDrawingBox: (isDrawingBox) => set({ isDrawingBox }),
  setBoxStartCoord: (boxStartCoord) => set({ boxStartCoord }),

  gridData: null,
  setGridData: (gridData) => set({ gridData }),
  roadGraph: null,
  activeGraphId: null,
  spatialIndex: null,
  recordingLevel: 'full',
  setRecordingLevel: (recordingLevel) => set({ recordingLevel }),

  inspectedNode: null,
  inspectedEdge: null,
  inspectNearestAt: (coord: LatLng) => {
    const { roadGraph, spatialIndex, travelProfile } = get();
    if (!roadGraph || !spatialIndex) return;
    const nodeSnap = spatialIndex.snap(coord.lat, coord.lng, travelProfile);
    const edgeSnap = spatialIndex.snapToEdge(coord.lat, coord.lng, travelProfile);
    set({
      inspectedNode: nodeSnap ? inspectNode(roadGraph, nodeSnap.nodeId) : null,
      inspectedEdge: edgeSnap ? inspectEdge(roadGraph, edgeSnap.edgeId) : null,
    });
  },
  clearInspection: () => set({ inspectedNode: null, inspectedEdge: null }),

  cancelRoadFetch: () => {
    latestFetchSeq++;
    if (activeFetchController) {
      activeFetchController.abort();
      activeFetchController = null;
    }
    if (activeWorkerRequestId) {
      computeWorkerClient.cancelRequest(activeWorkerRequestId);
      activeWorkerRequestId = null;
    }
    const { status, gridData, roadGraph } = get();
    if (status === 'loading_roads' || status === 'rasterizing') {
      set({
        status: gridData || roadGraph ? 'ready' : 'idle',
        jobLifecycle: 'cancelled',
      });
    }
  },

  cancelComputation: () => {
    latestSearchSeq++;
    if (activeWorkerRequestId) {
      computeWorkerClient.cancelRequest(activeWorkerRequestId);
      activeWorkerRequestId = null;
    }
    const { gridData, roadGraph } = get();
    set({
      isPlaying: false,
      status: gridData || roadGraph ? 'ready' : 'idle',
      jobLifecycle: 'cancelled',
    });
  },

  loadBundledDataset: async (dataset: BundledDataset) => {
    const seq = ++latestFetchSeq;
    const cacheKey = `bundled|${dataset.id}`;
    set({
      status: 'rasterizing',
      jobLifecycle: 'building_graph',
      errorMessage: null,
      bounds: dataset.bounds,
      center: dataset.center,
      zoom: dataset.zoom,
      flyToTarget: { lat: dataset.center[0], lng: dataset.center[1], zoom: dataset.zoom },
    });

    try {
      const buildStart = performance.now();
      const { graph, gridData } = await computeWorkerClient.buildNetwork(
        cacheKey,
        dataset.roads,
        dataset.turnRestrictions,
        dataset.bounds,
        {
          onRequestCreated: (reqId) => {
            activeWorkerRequestId = reqId;
          },
        }
      );
      const buildMs = performance.now() - buildStart;
      activeWorkerRequestId = null;
      if (seq !== latestFetchSeq) return false;

      const spatialIndex = new SpatialIndex(graph);
      await datasetCache.putNetwork(
        cacheKey,
        dataset.name,
        'bundled',
        dataset.bounds,
        dataset.roads,
        dataset.turnRestrictions,
        graph,
        gridData,
        'bundled'
      );

      set({
        gridData,
        roadGraph: graph,
        activeGraphId: cacheKey,
        activeRegionLabel: dataset.name,
        networkFetchMs: 0,
        graphBuildMs: buildMs,
        lastRoadWarnings: [],
        retryCountdownSec: 0,
        spatialIndex,
        inspectedNode: null,
        inspectedEdge: null,
        status: 'ready',
        jobLifecycle: 'ready',
        loadStage: 'ready',
        loadStageDetail: `Ready (${graph.nodeCount.toLocaleString()} nodes, ${graph.edgeCount.toLocaleString()} edges)`,
        startCoord: null,
        endCoord: null,
        startPoint: null,
        endPoint: null,
        startNodeId: null,
        endNodeId: null,
        startSnapInfo: null,
        endSnapInfo: null,
        simulationResult: null,
        finalPath: null,
        finalPathProgress: 0,
        noPathFoundReason: null,
        showFinalPath: true,
        graphRun: null,
        compareRun: null,
        playbackIndex: 0,
        comparePlaybackIndex: 0,
        pathRevealProgress: 0,
        comparePathRevealProgress: 0,
        elapsedTimeMs: 0,
        compareElapsedTimeMs: 0,
        primaryCompleted: false,
        compareCompleted: false,
        isPlaying: false,
        currentStep: 0,
        totalSteps: 0,
        toastMessage: `Loaded offline dataset: ${dataset.name}`,
      });
      return true;
    } catch (err: unknown) {
      activeWorkerRequestId = null;
      if (err instanceof WorkerCancelledError || seq !== latestFetchSeq) return false;
      set({
        status: get().roadGraph ? 'ready' : 'idle',
        jobLifecycle: 'failed',
        errorMessage: err instanceof Error ? err.message : 'Failed to load bundled dataset',
      });
      return false;
    }
  },

  loadCachedDataset: async (cacheKey: string) => {
    const seq = ++latestFetchSeq;
    const bundle = await datasetCache.getNetwork(cacheKey);
    if (!bundle || seq !== latestFetchSeq) return false;

    const spatialIndex = new SpatialIndex(bundle.graph);
    await computeWorkerClient.setGraph(cacheKey, bundle.graph);
    if (seq !== latestFetchSeq) return false;

    const centerLat = (bundle.meta.bounds.south + bundle.meta.bounds.north) / 2;
    const centerLng = (bundle.meta.bounds.west + bundle.meta.bounds.east) / 2;

    set({
      bounds: bundle.meta.bounds,
      center: [centerLat, centerLng],
      flyToTarget: { lat: centerLat, lng: centerLng, zoom: 15 },
      gridData: bundle.gridData,
      roadGraph: bundle.graph,
      activeGraphId: cacheKey,
      spatialIndex,
      inspectedNode: null,
      inspectedEdge: null,
      status: 'ready',
      jobLifecycle: 'ready',
      startCoord: null,
      endCoord: null,
      startPoint: null,
      endPoint: null,
      startNodeId: null,
      endNodeId: null,
      simulationResult: null,
      finalPath: null,
      finalPathProgress: 0,
      noPathFoundReason: null,
      showFinalPath: true,
      graphRun: null,
      compareRun: null,
      playbackIndex: 0,
      comparePlaybackIndex: 0,
      pathRevealProgress: 0,
      comparePathRevealProgress: 0,
      elapsedTimeMs: 0,
      compareElapsedTimeMs: 0,
      primaryCompleted: false,
      compareCompleted: false,
      isPlaying: false,
      currentStep: 0,
      totalSteps: 0,
      toastMessage: `Loaded cached dataset (${bundle.meta.nodeCount.toLocaleString()} nodes)`,
    });
    return true;
  },

  fetchRoadsForBounds: async (
    bounds: MapBounds,
    options?: { preserveEndpoints?: boolean }
  ) => {
    const preserveEndpoints = options?.preserveEndpoints ?? false;
    const validation = validateBoxBounds(bounds);
    if (!validation.valid) {
      const reason = validation.reason || 'Invalid bounding box.';
      set({
        loadStage: 'error',
        loadStageDetail: reason,
        errorMessage: reason,
        lastFailedBounds: bounds,
        lastFailedPreserveEndpoints: preserveEndpoints,
      });
      return false;
    }

    const seq = ++latestFetchSeq;
    if (activeFetchController) {
      activeFetchController.abort();
    }
    if (activeWorkerRequestId) {
      computeWorkerClient.cancelRequest(activeWorkerRequestId);
      activeWorkerRequestId = null;
    }
    const controller = new AbortController();
    activeFetchController = controller;

    const activeProfile = get().travelProfile;
    const cacheKey = buildDatasetCacheKey({
      bounds,
      providerId: 'overpass',
      profile: activeProfile,
    });

    const previousBounds = get().bounds;
    set({
      status: 'loading_roads',
      jobLifecycle: 'loading',
      loadStage: 'querying_overpass',
      loadStageDetail: 'Querying Overpass…',
      errorMessage: null,
      lastFailedBounds: null,
      bounds,
    });

    const resolveEndpointSnapping = (
      graph: RoadGraph,
      spatialIndex: SpatialIndex
    ): {
      startCoord: LatLng | null;
      endCoord: LatLng | null;
      startNodeId: number | null;
      endNodeId: number | null;
    } => {
      if (!preserveEndpoints) {
        return {
          startCoord: null,
          endCoord: null,
          startNodeId: null,
          endNodeId: null,
        };
      }
      const { startCoord: curStart, endCoord: curEnd, travelProfile } = get();
      let startNodeId: number | null = null;
      let nextStart = curStart;
      if (curStart && isCoordInsideBounds(curStart, bounds)) {
        const edgeSnap = spatialIndex.snapToEdge(curStart.lat, curStart.lng, travelProfile);
        const nodeSnap = edgeSnap ? null : spatialIndex.snap(curStart.lat, curStart.lng, travelProfile);
        if (edgeSnap) {
          startNodeId = edgeSnap.nodeId;
          nextStart = { lat: graph.nodeLats[edgeSnap.nodeId], lng: graph.nodeLngs[edgeSnap.nodeId] };
        } else if (nodeSnap) {
          startNodeId = nodeSnap.nodeId;
          nextStart = { lat: nodeSnap.lat, lng: nodeSnap.lng };
        }
      }

      let endNodeId: number | null = null;
      let nextEnd = curEnd;
      if (curEnd && isCoordInsideBounds(curEnd, bounds)) {
        const edgeSnap = spatialIndex.snapToEdge(curEnd.lat, curEnd.lng, travelProfile);
        const nodeSnap = edgeSnap ? null : spatialIndex.snap(curEnd.lat, curEnd.lng, travelProfile);
        if (edgeSnap) {
          endNodeId = edgeSnap.nodeId;
          nextEnd = { lat: graph.nodeLats[edgeSnap.nodeId], lng: graph.nodeLngs[edgeSnap.nodeId] };
        } else if (nodeSnap) {
          endNodeId = nodeSnap.nodeId;
          nextEnd = { lat: nodeSnap.lat, lng: nodeSnap.lng };
        }
      }

      return { startCoord: nextStart, endCoord: nextEnd, startNodeId, endNodeId };
    };

    const persistLastBox = (key: string, b: MapBounds) => {
      if (typeof localStorage === 'undefined') return;
      try {
        localStorage.setItem(
          'pathfinder_last_box_v2',
          JSON.stringify({
            cacheKey: key,
            bounds: b,
            center: [(b.south + b.north) / 2, (b.west + b.east) / 2],
            zoom: get().zoom,
          })
        );
      } catch {
        // Ignore storage quota errors cleanly
      }
    };

    try {
      // Check persistent IndexedDB / memory cache first (exact key, then covering extract)
      const cached =
        (await datasetCache.getNetwork(cacheKey)) ??
        (await datasetCache.findCoveringNetwork(bounds, 'overpass', activeProfile));
      if (cached && seq === latestFetchSeq) {
        const spatialIndex = new SpatialIndex(cached.graph);
        await computeWorkerClient.setGraph(cached.graph ? cached.meta.key : cacheKey, cached.graph);
        if (seq !== latestFetchSeq) return false;
        const snappedEnds = resolveEndpointSnapping(cached.graph, spatialIndex);
        persistLastBox(cached.meta.key, bounds);

        set({
          gridData: cached.gridData,
          roadGraph: cached.graph,
          activeGraphId: cached.meta.key,
          activeRegionLabel: cached.meta.label,
          networkFetchMs: 0,
          graphBuildMs: 0,
          lastRoadWarnings: [],
          retryCountdownSec: 0,
          spatialIndex,
          inspectedNode: null,
          inspectedEdge: null,
          status: 'ready',
          jobLifecycle: 'ready',
          loadStage: 'ready',
          loadStageDetail: `Ready (${cached.graph.nodeCount.toLocaleString()} nodes, ${cached.graph.edgeCount.toLocaleString()} edges)`,
          ...snappedEnds,
          startPoint: null,
          endPoint: null,
          simulationResult: null,
          finalPath: null,
          finalPathProgress: 0,
          noPathFoundReason: null,
          showFinalPath: true,
          graphRun: null,
          compareRun: null,
          playbackIndex: 0,
          comparePlaybackIndex: 0,
          pathRevealProgress: 0,
          comparePathRevealProgress: 0,
          elapsedTimeMs: 0,
          compareElapsedTimeMs: 0,
          primaryCompleted: false,
          compareCompleted: false,
          isPlaying: false,
          currentStep: 0,
          totalSteps: 0,
          toastMessage: `Loaded region from local cache (${cached.graph.nodeCount.toLocaleString()} nodes)`,
        });
        return true;
      }

      const fetchStart = performance.now();
      const url = `/api/roads?south=${bounds.south}&west=${bounds.west}&north=${bounds.north}&east=${bounds.east}`;
      const res = await fetch(url, { signal: controller.signal });
      const data = await res.json();
      const networkFetchMs = performance.now() - fetchStart;

      if (seq !== latestFetchSeq) return false;

      if (!res.ok || !data.success) {
        const retrySec =
          typeof data.retryAfter === 'number' && data.retryAfter > 0
            ? data.retryAfter
            : res.status === 429
            ? 25
            : 0;
        if (retrySec > 0) {
          startRetryCountdown(retrySec, set);
        }
        throw new Error(data.message || data.error || `Road API failed (HTTP ${res.status}).`);
      }

      set({
        status: 'rasterizing',
        jobLifecycle: 'building_graph',
        loadStage: 'building_graph',
        loadStageDetail: 'Building graph…',
      });
      const roads: RoadWay[] = data.roads || [];
      const turnRestrictions: RawTurnRestriction[] = data.turnRestrictions || [];

      if (roads.length === 0) {
        throw new Error(
          'No drivable or walkable OSM streets found inside this box. Try drawing a larger box over streets.'
        );
      }

      const buildStart = performance.now();
      const { graph, gridData: grid } = await computeWorkerClient.buildNetwork(
        cacheKey,
        roads,
        turnRestrictions,
        bounds,
        {
          targetResolution: 120,
          roadThickness: 1,
          onRequestCreated: (reqId) => {
            activeWorkerRequestId = reqId;
          },
        }
      );
      const graphBuildMs = performance.now() - buildStart;
      activeWorkerRequestId = null;

      if (seq !== latestFetchSeq) return false;

      if (graph.nodeCount === 0 || graph.edgeCount === 0) {
        throw new Error(
          'Road extract produced an empty graph (0 intersections). Try a larger urban bounding box.'
        );
      }

      const spatialIndex = new SpatialIndex(graph);

      // Persist asynchronously to IndexedDB cache
      set({ loadStage: 'caching_extract', loadStageDetail: 'Caching extract…' });
      const label = `OSM ${bounds.south.toFixed(3)}, ${bounds.west.toFixed(3)}`;
      await datasetCache.putNetwork(
        cacheKey,
        label,
        'overpass',
        bounds,
        roads,
        turnRestrictions,
        graph,
        grid,
        'osm'
      );
      persistLastBox(cacheKey, bounds);

      if (seq !== latestFetchSeq) return false;

      const snappedEnds = resolveEndpointSnapping(graph, spatialIndex);
      const roadWarnings: string[] = Array.isArray(data.limitations) ? data.limitations : [];

      set({
        gridData: grid,
        roadGraph: graph,
        activeGraphId: cacheKey,
        activeRegionLabel: label,
        networkFetchMs,
        graphBuildMs,
        lastRoadWarnings: roadWarnings,
        retryCountdownSec: 0,
        spatialIndex,
        inspectedNode: null,
        inspectedEdge: null,
        status: 'ready',
        jobLifecycle: 'ready',
        loadStage: 'ready',
        loadStageDetail: `Ready (${graph.nodeCount.toLocaleString()} nodes, ${graph.edgeCount.toLocaleString()} edges)`,
        ...snappedEnds,
        startPoint: null,
        endPoint: null,
        simulationResult: null,
        finalPath: null,
        finalPathProgress: 0,
        noPathFoundReason: null,
        showFinalPath: true,
        graphRun: null,
        compareRun: null,
        playbackIndex: 0,
        comparePlaybackIndex: 0,
        pathRevealProgress: 0,
        comparePathRevealProgress: 0,
        elapsedTimeMs: 0,
        compareElapsedTimeMs: 0,
        primaryCompleted: false,
        compareCompleted: false,
        isPlaying: false,
        currentStep: 0,
        totalSteps: 0,
      });

      return true;
    } catch (err: unknown) {
      activeWorkerRequestId = null;
      if (
        (err as { name?: string })?.name === 'AbortError' ||
        err instanceof WorkerCancelledError ||
        seq !== latestFetchSeq
      ) {
        if (get().roadGraph && previousBounds) {
          set({ bounds: previousBounds });
        }
        return false;
      }
      const message = (err as Error)?.message || 'Failed to load roads';
      const { roadGraph } = get();
      set({
        status: roadGraph ? 'ready' : 'idle',
        jobLifecycle: 'failed',
        loadStage: 'error',
        loadStageDetail: message,
        // Preserve previous working bounds if an existing graph remains active
        bounds: roadGraph && previousBounds ? previousBounds : bounds,
        lastFailedBounds: bounds,
        lastFailedPreserveEndpoints: preserveEndpoints,
        errorMessage: message,
      });
      return false;
    } finally {
      if (activeFetchController === controller) {
        activeFetchController = null;
      }
    }
  },

  retryLastRoadFetch: async () => {
    const { lastFailedBounds, bounds, lastFailedPreserveEndpoints, fetchRoadsForBounds } = get();
    const target = lastFailedBounds ?? bounds;
    if (!target) return false;
    return fetchRoadsForBounds(target, { preserveEndpoints: lastFailedPreserveEndpoints });
  },

  snapEndpointsIntoBox: () => {
    const {
      roadGraph,
      spatialIndex,
      startCoord,
      endCoord,
      startNodeId,
      endNodeId,
      travelProfile,
    } = get();
    if (!roadGraph || !spatialIndex || roadGraph.nodeCount === 0) return 0;

    let snappedCount = 0;
    let nextStart = startCoord;
    let nextStartNode = startNodeId;
    if (startCoord) {
      const e = spatialIndex.snapToEdge(startCoord.lat, startCoord.lng, travelProfile);
      const n = e ? null : spatialIndex.snap(startCoord.lat, startCoord.lng, travelProfile);
      const nid = e ? e.nodeId : n ? n.nodeId : null;
      if (nid !== null) {
        nextStart = { lat: roadGraph.nodeLats[nid], lng: roadGraph.nodeLngs[nid] };
        nextStartNode = nid;
        snappedCount++;
      }
    }

    let nextEnd = endCoord;
    let nextEndNode = endNodeId;
    if (endCoord) {
      const e = spatialIndex.snapToEdge(endCoord.lat, endCoord.lng, travelProfile);
      const n = e ? null : spatialIndex.snap(endCoord.lat, endCoord.lng, travelProfile);
      const nid = e ? e.nodeId : n ? n.nodeId : null;
      if (nid !== null) {
        nextEnd = { lat: roadGraph.nodeLats[nid], lng: roadGraph.nodeLngs[nid] };
        nextEndNode = nid;
        snappedCount++;
      }
    }

    set({
      startCoord: nextStart,
      startNodeId: nextStartNode,
      endCoord: nextEnd,
      endNodeId: nextEndNode,
      errorMessage: null,
      toastMessage: snappedCount > 0 ? 'Snapped endpoints onto streets inside the loaded box.' : null,
    });
    return snappedCount;
  },

  exploreCurrentBox: async () => {
    const { bounds, center, startCoord, endCoord, fullSweepMode, fetchRoadsForBounds } = get();
    const targetBounds = bounds ?? createBBoxFromCenter({ lat: center[0], lng: center[1] }, 950);
    const needLoad = !get().roadGraph || !get().bounds;
    const ok = needLoad
      ? await fetchRoadsForBounds(targetBounds, { preserveEndpoints: Boolean(startCoord || endCoord) })
      : true;
    if (!ok) return false;

    const afterLoad = get();
    if (afterLoad.startCoord || afterLoad.endCoord) {
      afterLoad.snapEndpointsIntoBox();
    }

    const ready = get();
    const check = evaluatePostBoxLoad({
      fetchOk: true,
      graphNodeCount: ready.roadGraph?.nodeCount ?? 0,
      startCoord: ready.startCoord,
      endCoord: ready.endCoord,
      startNodeId: ready.startNodeId,
      endNodeId: ready.endNodeId,
      bounds: ready.bounds,
      fullSweepMode,
    });

    if (check.autoRun) {
      ready.runGraphSearch();
      return true;
    }

    if (check.hint) {
      set({ toastMessage: check.hint });
    }
    return false;
  },

  compareOnCurrentBox: async () => {
    set({ compareMode: true });
    return get().exploreCurrentBox();
  },

  restoreLastBoxFromCache: async () => {
    if (typeof localStorage === 'undefined') return false;
    const current = get();
    if (current.roadGraph || current.bounds || current.jobLifecycle !== 'idle') return false;
    try {
      const raw = localStorage.getItem('pathfinder_last_box_v2');
      if (!raw) return false;
      const parsed = JSON.parse(raw) as { cacheKey?: string };
      if (!parsed?.cacheKey) return false;
      return current.loadCachedDataset(parsed.cacheKey);
    } catch {
      return false;
    }
  },

  expandBounds: async (factor: number = 1.5) => {
    const { bounds, center, fetchRoadsForBounds } = get();
    const base = bounds ?? createBBoxFromCenter({ lat: center[0], lng: center[1] }, 1000);
    const midLat = (base.south + base.north) / 2;
    const midLng = (base.west + base.east) / 2;
    const halfLat = Math.min(0.145, Math.max(0.004, ((base.north - base.south) / 2) * factor));
    const halfLng = Math.min(0.195, Math.max(0.005, ((base.east - base.west) / 2) * factor));
    const expanded: MapBounds = {
      south: Math.max(-85, midLat - halfLat),
      north: Math.min(85, midLat + halfLat),
      west: Math.max(-180, midLng - halfLng),
      east: Math.min(180, midLng + halfLng),
    };
    set({ flyToTarget: { lat: midLat, lng: midLng, zoom: Math.max(11, get().zoom - 1) } });
    return fetchRoadsForBounds(expanded, { preserveEndpoints: true });
  },

  fitBoundsToEndpoints: async () => {
    const { startCoord, endCoord, center, fetchRoadsForBounds } = get();
    if (!startCoord || !endCoord) {
      return false;
    }
    const corridor = computeGenerousCorridorBounds(startCoord, endCoord);
    const midLat = (corridor.south + corridor.north) / 2;
    const midLng = (corridor.west + corridor.east) / 2;
    set({
      flyToTarget: { lat: midLat, lng: midLng, zoom: get().zoom || 14 },
      toastMessage: `Loading street network covering Start & Destination (around ${(center[0]).toFixed(2)})...`,
    });
    return fetchRoadsForBounds(corridor, { preserveEndpoints: true });
  },

  placementTarget: 'auto',
  setPlacementTarget: (placementTarget) => set({ placementTarget }),

  startCoord: null,
  endCoord: null,
  startPoint: null,
  endPoint: null,
  startNodeId: null,
  endNodeId: null,
  startSnapInfo: null,
  endSnapInfo: null,
  setStartCoord: (coord, pt = null, nodeId = null) =>
    set({
      startCoord: coord,
      startPoint: pt,
      startNodeId: nodeId,
      startSnapInfo: coord
        ? {
            selectedCoord: coord,
            snappedCoord: coord,
            distanceMeters: 0,
            isFar: false,
            nodeId,
          }
        : null,
    }),
  setEndCoord: (coord, pt = null, nodeId = null) =>
    set({
      endCoord: coord,
      endPoint: pt,
      endNodeId: nodeId,
      endSnapInfo: coord
        ? {
            selectedCoord: coord,
            snappedCoord: coord,
            distanceMeters: 0,
            isFar: false,
            nodeId,
          }
        : null,
    }),

  snapAndSetStartCoord: (coord: LatLng) => {
    const { spatialIndex, roadGraph, travelProfile, bounds } = get();
    const outsideBounds =
      bounds !== null &&
      (coord.lat < bounds.south ||
        coord.lat > bounds.north ||
        coord.lng < bounds.west ||
        coord.lng > bounds.east);

    if (!spatialIndex || !roadGraph || roadGraph.nodeCount === 0 || outsideBounds) {
      set({
        startCoord: coord,
        startNodeId: null,
        startSnapInfo: null,
        errorMessage: null,
      });
      return null;
    }

    const edgeSnap = spatialIndex.snapToEdge(coord.lat, coord.lng, travelProfile);
    const snap = spatialIndex.snap(coord.lat, coord.lng, travelProfile);
    const chosenNode = edgeSnap ? edgeSnap.nodeId : snap ? snap.nodeId : null;
    if (chosenNode !== null) {
      const snappedCoord = {
        lat: roadGraph.nodeLats[chosenNode],
        lng: roadGraph.nodeLngs[chosenNode],
      };
      const distMeters = edgeSnap ? edgeSnap.distanceMeters : snap ? snap.distanceMeters : 0;
      const eid = edgeSnap ? edgeSnap.edgeId : snap?.nearestEdgeId;
      const streetName = eid !== undefined && eid >= 0 ? roadGraph.edgeNames[eid] : undefined;
      const hwType = eid !== undefined && eid >= 0 ? getEdgeHighwayType(roadGraph, eid) : undefined;
      set({
        startCoord: snappedCoord,
        startNodeId: chosenNode,
        startSnapInfo: {
          selectedCoord: coord,
          snappedCoord,
          distanceMeters: distMeters,
          isFar: distMeters > 150,
          streetName,
          highwayType: hwType,
          nodeId: chosenNode,
          edgeId: eid,
          componentId: roadGraph.componentIds?.[chosenNode],
        },
        inspectedNode: inspectNode(roadGraph, chosenNode),
        inspectedEdge: edgeSnap ? inspectEdge(roadGraph, edgeSnap.edgeId) : null,
        errorMessage: null,
        toastMessage: null,
      });
      return snap ?? {
        nodeId: chosenNode,
        lat: snappedCoord.lat,
        lng: snappedCoord.lng,
        distanceMeters: distMeters,
        isFar: distMeters > 150,
      };
    }
    set({ startCoord: coord, startNodeId: null, startSnapInfo: null, errorMessage: null });
    return null;
  },

  snapAndSetEndCoord: (coord: LatLng) => {
    const { spatialIndex, roadGraph, travelProfile, bounds } = get();
    const outsideBounds =
      bounds !== null &&
      (coord.lat < bounds.south ||
        coord.lat > bounds.north ||
        coord.lng < bounds.west ||
        coord.lng > bounds.east);

    if (!spatialIndex || !roadGraph || roadGraph.nodeCount === 0 || outsideBounds) {
      set({
        endCoord: coord,
        endNodeId: null,
        endSnapInfo: null,
        errorMessage: null,
      });
      return null;
    }

    const edgeSnap = spatialIndex.snapToEdge(coord.lat, coord.lng, travelProfile);
    const snap = spatialIndex.snap(coord.lat, coord.lng, travelProfile);
    const chosenNode = edgeSnap ? edgeSnap.nodeId : snap ? snap.nodeId : null;
    if (chosenNode !== null) {
      const snappedCoord = {
        lat: roadGraph.nodeLats[chosenNode],
        lng: roadGraph.nodeLngs[chosenNode],
      };
      const distMeters = edgeSnap ? edgeSnap.distanceMeters : snap ? snap.distanceMeters : 0;
      const eid = edgeSnap ? edgeSnap.edgeId : snap?.nearestEdgeId;
      const streetName = eid !== undefined && eid >= 0 ? roadGraph.edgeNames[eid] : undefined;
      const hwType = eid !== undefined && eid >= 0 ? getEdgeHighwayType(roadGraph, eid) : undefined;
      set({
        endCoord: snappedCoord,
        endNodeId: chosenNode,
        endSnapInfo: {
          selectedCoord: coord,
          snappedCoord,
          distanceMeters: distMeters,
          isFar: distMeters > 150,
          streetName,
          highwayType: hwType,
          nodeId: chosenNode,
          edgeId: eid,
          componentId: roadGraph.componentIds?.[chosenNode],
        },
        inspectedNode: inspectNode(roadGraph, chosenNode),
        inspectedEdge: edgeSnap ? inspectEdge(roadGraph, edgeSnap.edgeId) : null,
        errorMessage: null,
        toastMessage: null,
      });
      return snap ?? {
        nodeId: chosenNode,
        lat: snappedCoord.lat,
        lng: snappedCoord.lng,
        distanceMeters: distMeters,
        isFar: distMeters > 150,
      };
    }
    set({ endCoord: coord, endNodeId: null, endSnapInfo: null, errorMessage: null });
    return null;
  },

  algorithm: 'bidirectional_astar',
  algorithmOptions: {
    allowDiagonal: true,
    heuristic: 'octile',
  },
  setAlgorithm: (algorithm) => {
    const isHopAlgo = algorithm === 'bfs' || algorithm === 'bidirectional_bfs';
    set((state) => ({
      algorithm,
      routingObjective: isHopAlgo ? 'fewest_hops' : state.costMode,
    }));
  },
  setAlgorithmOptions: (opts) =>
    set((state) => ({
      algorithmOptions: { ...state.algorithmOptions, ...opts },
    })),
  costMode: 'shortest',
  routingObjective: 'shortest',
  setCostMode: (costMode) => set({ costMode, routingObjective: costMode }),
  setRoutingObjective: (routingObjective) => {
    if (routingObjective === 'fewest_hops') {
      set((state) => ({
        routingObjective,
        algorithm:
          state.algorithm === 'bidirectional_bfs' ? 'bidirectional_bfs' : 'bfs',
      }));
    } else {
      set({ costMode: routingObjective, routingObjective });
    }
  },
  travelProfile: 'driving',
  setTravelProfile: (travelProfile) => {
    set({ travelProfile });
    const { roadGraph, startCoord, endCoord, snapAndSetStartCoord, snapAndSetEndCoord } = get();
    if (roadGraph && roadGraph.nodeCount > 0) {
      if (startCoord) snapAndSetStartCoord(startCoord);
      if (endCoord) snapAndSetEndCoord(endCoord);
    }
  },
  explorationMode: 'deep',
  setExplorationMode: (explorationMode) => {
    const isFull = explorationMode === 'full_network';
    const { roadGraph, recordingLevel } = get();
    if (
      isFull &&
      roadGraph &&
      (roadGraph.edgeCount > 25_000 || roadGraph.nodeCount > 15_000) &&
      recordingLevel === 'full'
    ) {
      set({
        explorationMode,
        fullSweepMode: true,
        recordingLevel: 'compact',
        sweepAutoCompactNote:
          'Large graph (>25k edges): auto-switched recording to Compact for smooth full-network playback.',
      });
    } else {
      set({
        explorationMode,
        fullSweepMode: isFull,
        sweepAutoCompactNote: isFull ? get().sweepAutoCompactNote : null,
      });
    }
  },
  extendedExplorationPercent: 15,
  setExtendedExplorationPercent: (extendedExplorationPercent) =>
    set({ extendedExplorationPercent: Math.max(0, Math.min(100, extendedExplorationPercent)) }),
  fullSweepMode: false,
  fullSweepVariant: 'full_bfs',
  sweepAutoCompactNote: null,
  explorationDirection: 'forward',

  alternativeCount: 1,
  setAlternativeCount: (alternativeCount) =>
    set({ alternativeCount: Math.max(1, Math.min(10, alternativeCount)), selectedAlternativeIndex: 0 }),
  diversityFilter: false,
  setDiversityFilter: (diversityFilter) => set({ diversityFilter }),
  selectedAlternativeIndex: 0,
  setSelectedAlternativeIndex: (selectedAlternativeIndex) => set({ selectedAlternativeIndex }),
  isolateSelectedAlternative: false,
  setIsolateSelectedAlternative: (isolateSelectedAlternative) => set({ isolateSelectedAlternative }),
  exploredOpacity: 0.9,
  setExploredOpacity: (exploredOpacity) => set({ exploredOpacity: Math.max(0.1, Math.min(1, exploredOpacity)) }),
  showExploredRoads: true,
  setShowExploredRoads: (showExploredRoads) => set({ showExploredRoads }),
  showAlternativeRoutes: true,
  setShowAlternativeRoutes: (showAlternativeRoutes) => set({ showAlternativeRoutes }),

  durationPreset: 'quick_10s',
  setDurationPreset: (durationPreset) => set({ durationPreset }),
  customDurationSec: 30,
  setCustomDurationSec: (customDurationSec) =>
    set({ customDurationSec: Math.max(2, Math.min(600, customDurationSec)) }),
  speedMultiplier: 1,
  setSpeedMultiplier: (speedMultiplier) => set({ speedMultiplier }),
  networkFetchMs: 0,
  graphBuildMs: 0,
  liveFps: 0,
  setLiveFps: (liveFps) => set({ liveFps }),
  retryCountdownSec: 0,
  lastRoadWarnings: [],
  activeRegionLabel: null,
  setExplorationDirection: (explorationDirection) => {
    set({ explorationDirection });
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem('pathfinder_exploration_direction_v2', explorationDirection);
      } catch {
        // ignore storage quota
      }
    }
  },
  restoreDirectionPreference: () => {
    if (typeof localStorage === 'undefined') return;
    try {
      const saved = localStorage.getItem('pathfinder_exploration_direction_v2');
      if (saved === 'forward' || saved === 'reverse' || saved === 'bidirectional') {
        set({ explorationDirection: saved });
      }
    } catch {
      // ignore storage read failure
    }
  },
  setFullSweepMode: (enabled) => {
    const { roadGraph, recordingLevel } = get();
    if (
      enabled &&
      roadGraph &&
      (roadGraph.edgeCount > 25_000 || roadGraph.nodeCount > 15_000) &&
      recordingLevel === 'full'
    ) {
      set({
        fullSweepMode: true,
        recordingLevel: 'compact',
        sweepAutoCompactNote:
          'Large graph (>25k edges): auto-switched recording to Compact for smooth full-network playback.',
      });
    } else {
      set({
        fullSweepMode: enabled,
        sweepAutoCompactNote: enabled ? get().sweepAutoCompactNote : null,
      });
    }
  },
  setFullSweepVariant: (fullSweepVariant) => set({ fullSweepVariant }),

  compareMode: false,
  compareAlgorithm: 'dijkstra',
  setCompareMode: (compareMode) => set({ compareMode }),
  setCompareAlgorithm: (compareAlgorithm) => set({ compareAlgorithm }),
  compareRun: null,
  setCompareRun: (compareRun) => set({ compareRun }),
  comparePlaybackIndex: 0,
  setComparePlaybackIndex: (comparePlaybackIndex) => set({ comparePlaybackIndex }),
  comparePathRevealProgress: 0,
  setComparePathRevealProgress: (comparePathRevealProgress) => set({ comparePathRevealProgress }),
  elapsedTimeMs: 0,
  setElapsedTimeMs: (elapsedTimeMs) => set({ elapsedTimeMs }),
  compareElapsedTimeMs: 0,
  setCompareElapsedTimeMs: (compareElapsedTimeMs) => set({ compareElapsedTimeMs }),
  primaryCompleted: false,
  setPrimaryCompleted: (primaryCompleted) => set({ primaryCompleted }),
  compareCompleted: false,
  setCompareCompleted: (compareCompleted) => set({ compareCompleted }),

  status: 'idle',
  setStatus: (status) => set({ status }),
  speed: 60,
  setSpeed: (speed) => set({ speed }),

  graphRun: null,
  setGraphRun: (graphRun) => set({ graphRun }),
  playbackIndex: 0,
  setPlaybackIndex: (playbackIndex) => set({ playbackIndex }),
  isPlaying: false,
  setIsPlaying: (isPlaying) => set({ isPlaying }),
  eventsPerFrame: 25,
  setEventsPerFrame: (eventsPerFrame) => set({ eventsPerFrame }),
  isAutoSpeed: true,
  setIsAutoSpeed: (isAutoSpeed) => set({ isAutoSpeed }),
  pathRevealProgress: 0,
  setPathRevealProgress: (pathRevealProgress) => set({ pathRevealProgress }),

  runGraphSearch: () => {
    const {
      startCoord,
      endCoord,
      roadGraph: initialGraph,
      startNodeId: initialStartNode,
      endNodeId: initialEndNode,
      algorithm,
      fullSweepMode,
      fullSweepVariant,
      explorationMode,
      extendedExplorationPercent,
      alternativeCount,
      diversityFilter,
      explorationDirection,
      costMode,
      travelProfile,
      recordingLevel,
      isAutoSpeed,
      eventsPerFrame,
      speedMultiplier,
      durationPreset,
      compareMode,
      compareAlgorithm,
    } = get();

    const searchOptions = {
      explorationMode,
      extendedExplorationPercent,
      alternativeCount,
      diversityFilter,
    };

    const isSweepOrOptionalEnd = fullSweepMode || explorationMode === 'full_network';
    const hasPreSnappedEndpoints = isSweepOrOptionalEnd
      ? !!initialGraph && initialGraph.nodeCount > 0 && initialStartNode !== null
      : !!initialGraph && initialGraph.nodeCount > 0 && initialStartNode !== null && initialEndNode !== null;

    if (isSweepOrOptionalEnd && !startCoord && !hasPreSnappedEndpoints) {
      set({ errorMessage: 'Please click the map to place a Start point for network exploration.' });
      return;
    }

    if (!isSweepOrOptionalEnd && (!startCoord || !endCoord) && !hasPreSnappedEndpoints) {
      set({ errorMessage: 'Please click the map to place both Start and Destination points.' });
      return;
    }

    const primaryAlgo: GraphAlgorithmId = fullSweepMode
      ? fullSweepVariant
      : algorithm === 'dijkstra' ||
        algorithm === 'astar' ||
        algorithm === 'bfs' ||
        algorithm === 'dfs' ||
        algorithm === 'greedy' ||
        algorithm === 'bidirectional_astar' ||
        algorithm === 'bidirectional_bfs' ||
        algorithm === 'bidirectional_dijkstra' ||
        algorithm === 'weighted_astar'
      ? algorithm
      : 'astar';

    const effectiveDirection: ExplorationDirection = fullSweepMode
      ? 'forward'
      : primaryAlgo === 'bidirectional_astar' ||
        primaryAlgo === 'bidirectional_dijkstra' ||
        primaryAlgo === 'bidirectional_bfs'
      ? 'bidirectional'
      : explorationDirection;

    const dirSupport = isDirectionSupported(primaryAlgo, effectiveDirection, fullSweepMode);
    if (!dirSupport.supported) {
      set({
        errorMessage:
          dirSupport.reason ||
          `Algorithm "${primaryAlgo}" does not support ${effectiveDirection} exploration.`,
      });
      return;
    }

    // Synchronous path when Worker API is unavailable (e.g. Node unit tests)
    if (typeof Worker === 'undefined') {
      const { roadGraph, startNodeId, endNodeId } = get();
      if (
        !roadGraph ||
        startNodeId === null ||
        (!isSweepOrOptionalEnd && endNodeId === null)
      ) {
        set({ errorMessage: 'Please set start and destination points on the road network.' });
        return;
      }
      const effectiveEnd = isSweepOrOptionalEnd ? (endNodeId ?? startNodeId) : endNodeId!;
      const run = runGraphAlgorithm(
        primaryAlgo,
        roadGraph,
        startNodeId,
        effectiveEnd,
        costMode,
        travelProfile,
        recordingLevel,
        effectiveDirection,
        searchOptions
      );
      const compRun =
        !fullSweepMode && compareMode
          ? runGraphAlgorithm(
              compareAlgorithm,
              roadGraph,
              startNodeId,
              effectiveEnd,
              costMode,
              travelProfile,
              recordingLevel,
              isDirectionSupported(compareAlgorithm, effectiveDirection, false).supported
                ? effectiveDirection
                : 'forward',
              searchOptions
            )
          : null;
      set(
        applyGraphSearchResults(
          run,
          compRun,
          isAutoSpeed,
          eventsPerFrame,
          speedMultiplier,
          durationPreset
        )
      );
      return;
    }

    const searchSeq = ++latestSearchSeq;
    set({ jobLifecycle: 'computing', errorMessage: null });

    void (async () => {
      try {
        // Automatically load/expand street network if endpoints lie outside current graph or box
        const curState = get();
        const activeBounds = curState.bounds ?? curState.roadGraph?.bounds;
        const eps = 1e-5;
        const startOutside =
          !!startCoord &&
          (!activeBounds ||
            startCoord.lat < activeBounds.south - eps ||
            startCoord.lat > activeBounds.north + eps ||
            startCoord.lng < activeBounds.west - eps ||
            startCoord.lng > activeBounds.east + eps);
        const endOutside =
          !fullSweepMode &&
          !!endCoord &&
          (!activeBounds ||
            endCoord.lat < activeBounds.south - eps ||
            endCoord.lat > activeBounds.north + eps ||
            endCoord.lng < activeBounds.west - eps ||
            endCoord.lng > activeBounds.east + eps);

        const needsCorridorFetch = fullSweepMode
          ? !!startCoord &&
            (!curState.roadGraph ||
              curState.roadGraph.nodeCount === 0 ||
              curState.startNodeId === null ||
              startOutside)
          : !!startCoord &&
            !!endCoord &&
            (!curState.roadGraph ||
              curState.roadGraph.nodeCount === 0 ||
              curState.startNodeId === null ||
              curState.endNodeId === null ||
              startOutside ||
              endOutside);

        if (needsCorridorFetch) {
          let ok = false;
          if (fullSweepMode && !endCoord && startCoord) {
            const box = createBBoxFromCenter(startCoord, 850);
            ok = await get().fetchRoadsForBounds(box, { preserveEndpoints: true });
          } else {
            ok = await get().fitBoundsToEndpoints();
          }
          if (searchSeq !== latestSearchSeq) return;
          if (!ok) {
            set({ jobLifecycle: 'failed', status: 'ready' });
            return;
          }
        }

        const readyState = get();
        if (
          !readyState.roadGraph ||
          readyState.roadGraph.nodeCount === 0 ||
          readyState.startNodeId === null ||
          (!fullSweepMode && readyState.endNodeId === null)
        ) {
          set({
            jobLifecycle: 'failed',
            status: 'ready',
            errorMessage: 'No drivable roads found around those coordinates. Try expanding the area.',
          });
          return;
        }

        let effectiveRecordingLevel = recordingLevel;
        if (
          fullSweepMode &&
          effectiveRecordingLevel === 'full' &&
          (readyState.roadGraph.edgeCount > 25_000 || readyState.roadGraph.nodeCount > 15_000)
        ) {
          effectiveRecordingLevel = 'compact';
          set({
            recordingLevel: 'compact',
            sweepAutoCompactNote:
              'Large graph (>25k edges): auto-switched recording to Compact for smooth full-network playback.',
          });
        }

        let activeGraphKey = readyState.activeGraphId || 'ad-hoc-graph';
        let activeGraph = readyState.roadGraph;
        let searchBounds = readyState.bounds;
        let activeStartNode = readyState.startNodeId;
        let activeEndNode = isSweepOrOptionalEnd
          ? readyState.endNodeId ?? readyState.startNodeId
          : readyState.endNodeId!;

        const MAX_AUTO_EXPAND_ATTEMPTS = 1;
        let run: GraphRun | null = null;

        for (let attempt = 0; attempt <= MAX_AUTO_EXPAND_ATTEMPTS; attempt++) {
          run = await computeWorkerClient.runGraphSearch(
            activeGraphKey,
            activeGraph,
            primaryAlgo,
            activeStartNode,
            activeEndNode,
            costMode,
            travelProfile,
            effectiveRecordingLevel,
            (reqId) => {
              activeWorkerRequestId = reqId;
            },
            effectiveDirection,
            searchOptions
          );
          if (searchSeq !== latestSearchSeq) return;

          const shouldEnlarge =
            !isSweepOrOptionalEnd &&
            attempt < MAX_AUTO_EXPAND_ATTEMPTS &&
            !!searchBounds &&
            !activeGraphKey.startsWith('bundled|') &&
            (!run.found || doesRouteTouchGraphBoundary(activeGraph, searchBounds, run));

          if (!shouldEnlarge) break;

          const enlargedBounds = computeEnlargedBounds(searchBounds!, 1.45);
          const prevArea = computeBBoxDimensionsMeters(searchBounds!).areaKm2;
          const nextArea = computeBBoxDimensionsMeters(enlargedBounds).areaKm2;
          if (nextArea <= prevArea * 1.05 || nextArea > MAX_BOX_AREA_KM2) {
            break;
          }

          set({
            toastMessage: !run.found
              ? 'No route in current box — enlarging road network area and re-searching...'
              : 'Route touches box boundary — enlarging road network area to check outer streets...',
          });

          const expandedOk = await get().fetchRoadsForBounds(enlargedBounds, {
            preserveEndpoints: true,
          });
          if (searchSeq !== latestSearchSeq) return;
          if (!expandedOk) break;

          const expandedState = get();
          if (
            !expandedState.roadGraph ||
            expandedState.roadGraph.nodeCount === 0 ||
            expandedState.startNodeId === null ||
            expandedState.endNodeId === null
          ) {
            break;
          }

          activeGraph = expandedState.roadGraph;
          activeGraphKey = expandedState.activeGraphId || 'ad-hoc-graph';
          searchBounds = expandedState.bounds;
          activeStartNode = expandedState.startNodeId;
          activeEndNode = expandedState.endNodeId;
        }

        if (!run) {
          throw new Error('Routing worker produced no result');
        }

        let compRun: GraphRun | null = null;
        if (!fullSweepMode && compareMode) {
          const compDir: ExplorationDirection = isDirectionSupported(
            compareAlgorithm,
            effectiveDirection,
            false
          ).supported
            ? effectiveDirection
            : 'forward';
          compRun = await computeWorkerClient.runGraphSearch(
            activeGraphKey,
            activeGraph,
            compareAlgorithm,
            activeStartNode,
            activeEndNode,
            costMode,
            travelProfile,
            effectiveRecordingLevel,
            (reqId) => {
              activeWorkerRequestId = reqId;
            },
            compDir,
            searchOptions
          );
          if (searchSeq !== latestSearchSeq) return;
        }
        activeWorkerRequestId = null;

        set(
          applyGraphSearchResults(
            run,
            compRun,
            isAutoSpeed,
            eventsPerFrame,
            speedMultiplier,
            durationPreset
          )
        );
      } catch (err: unknown) {
        activeWorkerRequestId = null;
        if (err instanceof WorkerCancelledError || searchSeq !== latestSearchSeq) return;
        set({
          jobLifecycle: 'failed',
          status: 'ready',
          errorMessage: err instanceof Error ? err.message : 'Routing worker failed',
        });
      }
    })();
  },

  skipToResult: () => {
    const { graphRun, compareRun, simulationResult } = get();
    set({
      playbackIndex: graphRun ? graphRun.edgeIds.length : 0,
      comparePlaybackIndex: compareRun ? compareRun.edgeIds.length : 0,
      currentStep: simulationResult ? simulationResult.steps.length : 0,
      pathRevealProgress: 1.0,
      comparePathRevealProgress: 1.0,
      finalPathProgress: 1.0,
      primaryCompleted: true,
      compareCompleted: true,
      isPlaying: false,
      status: 'completed',
      jobLifecycle: 'completed',
    });
  },

  stepPlayback: (delta: number) => {
    const { graphRun, compareRun, compareMode, playbackIndex, comparePlaybackIndex } = get();
    if (!graphRun) return;
    const nextPrimary = Math.max(0, Math.min(graphRun.edgeIds.length, playbackIndex + delta));
    const nextCompare = compareRun
      ? Math.max(0, Math.min(compareRun.edgeIds.length, comparePlaybackIndex + delta))
      : 0;

    const primaryDone = nextPrimary >= graphRun.edgeIds.length;
    const compareDone = !compareMode || !compareRun || nextCompare >= compareRun.edgeIds.length;
    const allDone = primaryDone && compareDone;

    set({
      playbackIndex: nextPrimary,
      comparePlaybackIndex: nextCompare,
      isPlaying: false,
      status: allDone ? 'completed' : 'paused',
      pathRevealProgress: primaryDone ? 1.0 : 0.0,
      comparePathRevealProgress: compareDone ? 1.0 : 0.0,
      finalPathProgress: primaryDone ? 1.0 : 0.0,
      primaryCompleted: primaryDone,
      compareCompleted: compareDone,
    });
  },

  currentStep: 0,
  totalSteps: 0,
  setCurrentStep: (currentStep) => set({ currentStep }),
  setTotalSteps: (totalSteps) => set({ totalSteps }),

  simulationResult: null,
  setSimulationResult: (simulationResult) => set({ simulationResult }),

  errorMessage: null,
  setErrorMessage: (errorMessage) => set({ errorMessage }),
  toastMessage: null,
  setToastMessage: (toastMessage) => set({ toastMessage }),

  sidebarOpen: true,
  setSidebarOpen: (sidebarOpen) => set({ sidebarOpen }),
  toggleSidebar: () => set((state) => ({ sidebarOpen: !state.sidebarOpen })),

  mobileSheetOpen: false,
  setMobileSheetOpen: (mobileSheetOpen) => set({ mobileSheetOpen }),

  themeMode: 'system',
  darkMode: false,
  setThemeMode: (themeMode) => {
    const prefersDark =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches;
    const isDark = themeMode === 'dark' || (themeMode === 'system' && prefersDark);
    if (typeof document !== 'undefined') {
      document.documentElement.classList.toggle('dark', isDark);
      document.documentElement.setAttribute('data-theme', themeMode);
      try {
        localStorage.setItem('theme', themeMode);
      } catch {
        // Ignore storage quota / private mode errors
      }
    }
    set({ themeMode, darkMode: isDark });
  },
  initThemeFromStorage: () => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    let stored: string | null = null;
    try {
      stored = localStorage.getItem('theme');
    } catch {
      stored = null;
    }
    const mode: ThemeMode =
      stored === 'light' || stored === 'dark' || stored === 'system' ? stored : 'system';
    const prefersDark =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches;
    const isDark = mode === 'dark' || (mode === 'system' && prefersDark);
    document.documentElement.classList.toggle('dark', isDark);
    document.documentElement.setAttribute('data-theme', mode);
    const isCb = document.documentElement.getAttribute('data-palette') === 'cb';
    set({ themeMode: mode, darkMode: isDark, colorBlindPalette: isCb });
  },
  syncSystemTheme: () => {
    const state = get();
    if (state.themeMode !== 'system') return;
    const prefersDark =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches;
    if (typeof document !== 'undefined') {
      document.documentElement.classList.toggle('dark', prefersDark);
      document.documentElement.setAttribute('data-theme', 'system');
    }
    if (state.darkMode !== prefersDark) {
      set({ darkMode: prefersDark });
    }
  },
  setDarkMode: (darkMode) => {
    get().setThemeMode(darkMode ? 'dark' : 'light');
  },
  toggleDarkMode: () => {
    const current = get().themeMode;
    const next: ThemeMode =
      current === 'light' ? 'dark' : current === 'dark' ? 'system' : 'light';
    get().setThemeMode(next);
  },

  colorBlindPalette: false,
  setColorBlindPalette: (colorBlindPalette) => {
    if (typeof document !== 'undefined') {
      if (colorBlindPalette) {
        document.documentElement.setAttribute('data-palette', 'cb');
        localStorage.setItem('palette', 'cb');
      } else {
        document.documentElement.removeAttribute('data-palette');
        localStorage.removeItem('palette');
      }
    }
    set({ colorBlindPalette });
  },
  toggleColorBlindPalette: () =>
    set((state) => {
      const next = !state.colorBlindPalette;
      if (typeof document !== 'undefined') {
        if (next) {
          document.documentElement.setAttribute('data-palette', 'cb');
          localStorage.setItem('palette', 'cb');
        } else {
          document.documentElement.removeAttribute('data-palette');
          localStorage.removeItem('palette');
        }
      }
      return { colorBlindPalette: next };
    }),

  resetSimulation: () =>
    set({
      status: get().gridData || get().roadGraph ? 'ready' : 'idle',
      jobLifecycle: get().gridData || get().roadGraph ? 'ready' : 'idle',
      startCoord: null,
      endCoord: null,
      startPoint: null,
      endPoint: null,
      startNodeId: null,
      endNodeId: null,
      startSnapInfo: null,
      endSnapInfo: null,
      inspectedNode: null,
      inspectedEdge: null,
      currentStep: 0,
      totalSteps: 0,
      playbackIndex: 0,
      comparePlaybackIndex: 0,
      pathRevealProgress: 0,
      comparePathRevealProgress: 0,
      elapsedTimeMs: 0,
      compareElapsedTimeMs: 0,
      liveFps: 0,
      primaryCompleted: false,
      compareCompleted: false,
      selectedAlternativeIndex: 0,
      isolateSelectedAlternative: false,
      finalPath: null,
      finalPathProgress: 0,
      noPathFoundReason: null,
      isPlaying: false,
      simulationResult: null,
      graphRun: null,
      compareRun: null,
    }),
}));
