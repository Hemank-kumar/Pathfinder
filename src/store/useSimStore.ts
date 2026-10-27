import { create } from 'zustand';
import { AlgorithmId, AlgorithmOptions, Point, Step } from '@/lib/algorithms/types';
import { GridMatrixData, rasterizeRoadsToGrid, RoadWay } from '@/lib/data/rasterize';
import { computeBBoxDimensionsMeters } from '@/lib/data/geo';
import { RoadGraph, buildRoadGraph } from '@/lib/data/buildGraph';
import { SpatialIndex, SnapResult } from '@/lib/data/graphSnapping';
import {
  GraphRun,
  GraphCostMode,
  GraphAlgorithmId,
  runGraphAlgorithm,
} from '@/lib/algorithms/graphVersions';

export interface MapBounds {
  south: number;
  west: number;
  north: number;
  east: number;
}

export interface LatLng {
  lat: number;
  lng: number;
}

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

  // Persistent Final Path Layer (Part A)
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

  // Selected Area
  bounds: MapBounds | null;
  setBounds: (bounds: MapBounds | null) => void;
  isDrawingBox: boolean;
  boxStartCoord: LatLng | null;
  setIsDrawingBox: (drawing: boolean) => void;
  setBoxStartCoord: (coord: LatLng | null) => void;

  // Road network & raster grid
  gridData: GridMatrixData | null;
  setGridData: (grid: GridMatrixData | null) => void;
  roadGraph: RoadGraph | null;
  spatialIndex: SpatialIndex | null;
  fetchRoadsForBounds: (bounds: MapBounds) => Promise<boolean>;

  // Start & End markers
  startCoord: LatLng | null;
  endCoord: LatLng | null;
  startPoint: Point | null;
  endPoint: Point | null;
  startNodeId: number | null;
  endNodeId: number | null;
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
  setCostMode: (mode: GraphCostMode) => void;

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
  darkMode: boolean;
  setDarkMode: (dark: boolean) => void;
  toggleDarkMode: () => void;
  colorBlindPalette: boolean;
  setColorBlindPalette: (cb: boolean) => void;
  toggleColorBlindPalette: () => void;

  // Reset
  resetSimulation: () => void;
}

export const useSimStore = create<SimState>((set, get) => ({
  viewMode: 'road_network',
  setViewMode: (viewMode) => set({ viewMode }),

  finalPath: null,
  setFinalPath: (finalPath) => set({ finalPath }),
  showFinalPath: true,
  setShowFinalPath: (showFinalPath) => set({ showFinalPath }),
  finalPathProgress: 0,
  setFinalPathProgress: (finalPathProgress) => set({ finalPathProgress }),
  noPathFoundReason: null,
  setNoPathFoundReason: (noPathFoundReason) => set({ noPathFoundReason }),

  center: [48.8566, 2.3522], // Paris center default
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
  spatialIndex: null,

  fetchRoadsForBounds: async (bounds: MapBounds) => {
    const { areaKm2 } = computeBBoxDimensionsMeters(bounds);
    if (areaKm2 > 25) {
      set({
        errorMessage: 'Selected region is too large (max ~5 km × 5 km). Please select a smaller area.',
      });
      return false;
    }

    set({ status: 'loading_roads', errorMessage: null, bounds });

    try {
      const url = `/api/roads?south=${bounds.south}&west=${bounds.west}&north=${bounds.north}&east=${bounds.east}`;
      const res = await fetch(url);
      const data = await res.json();

      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to download city road network.');
      }

      set({ status: 'rasterizing' });
      const roads: RoadWay[] = data.roads || [];

      // Rasterize into grid matrix (for Grid mode)
      const grid = rasterizeRoadsToGrid(roads, bounds, 120, 1);
      // Build road topological graph & spatial index (for Road Network mode)
      const graph = buildRoadGraph(roads);
      const spatialIndex = new SpatialIndex(graph);

      set({
        gridData: grid,
        roadGraph: graph,
        spatialIndex,
        status: 'ready',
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
      });

      return true;
    } catch (err: unknown) {
      const message = (err as Error)?.message || 'Failed to load roads';
      set({
        status: 'idle',
        errorMessage: message,
      });
      return false;
    }
  },

  startCoord: null,
  endCoord: null,
  startPoint: null,
  endPoint: null,
  startNodeId: null,
  endNodeId: null,
  setStartCoord: (coord, pt = null, nodeId = null) =>
    set({ startCoord: coord, startPoint: pt, startNodeId: nodeId }),
  setEndCoord: (coord, pt = null, nodeId = null) =>
    set({ endCoord: coord, endPoint: pt, endNodeId: nodeId }),

  snapAndSetStartCoord: (coord: LatLng) => {
    const { spatialIndex } = get();
    if (!spatialIndex) {
      set({ startCoord: coord, startNodeId: null });
      return null;
    }
    const snap = spatialIndex.snap(coord.lat, coord.lng);
    if (snap) {
      set({
        startCoord: { lat: snap.lat, lng: snap.lng },
        startNodeId: snap.nodeId,
        toastMessage: snap.isFar
          ? `Nearest intersection is ${Math.round(snap.distanceMeters)}m away (snapped)`
          : null,
      });
      return snap;
    }
    set({ startCoord: coord, startNodeId: null });
    return null;
  },

  snapAndSetEndCoord: (coord: LatLng) => {
    const { spatialIndex } = get();
    if (!spatialIndex) {
      set({ endCoord: coord, endNodeId: null });
      return null;
    }
    const snap = spatialIndex.snap(coord.lat, coord.lng);
    if (snap) {
      set({
        endCoord: { lat: snap.lat, lng: snap.lng },
        endNodeId: snap.nodeId,
        toastMessage: snap.isFar
          ? `Nearest intersection is ${Math.round(snap.distanceMeters)}m away (snapped)`
          : null,
      });
      return snap;
    }
    set({ endCoord: coord, endNodeId: null });
    return null;
  },

  algorithm: 'astar',
  algorithmOptions: {
    allowDiagonal: true,
    heuristic: 'euclidean',
  },
  setAlgorithm: (algorithm) => set({ algorithm }),
  setAlgorithmOptions: (opts) =>
    set((state) => ({
      algorithmOptions: { ...state.algorithmOptions, ...opts },
    })),
  costMode: 'shortest',
  setCostMode: (costMode) => set({ costMode }),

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

  // Road Graph Playback & Animation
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
      roadGraph,
      startNodeId,
      endNodeId,
      algorithm,
      costMode,
      isAutoSpeed,
      compareMode,
      compareAlgorithm,
    } = get();

    if (!roadGraph || startNodeId === null || endNodeId === null) {
      set({ errorMessage: 'Please set both start and destination points on the road network.' });
      return;
    }

    const primaryAlgo: GraphAlgorithmId =
      algorithm === 'dijkstra' ||
      algorithm === 'astar' ||
      algorithm === 'bfs' ||
      algorithm === 'dfs' ||
      algorithm === 'greedy'
        ? algorithm
        : 'astar';

    const run = runGraphAlgorithm(primaryAlgo, roadGraph, startNodeId, endNodeId, costMode);

    let compRun: GraphRun | null = null;
    if (compareMode) {
      compRun = runGraphAlgorithm(compareAlgorithm, roadGraph, startNodeId, endNodeId, costMode);
    }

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
    } else {
      noPathFoundReason =
        'No route found between selected points (points may be separated by one-way restrictions or in disconnected components).';
      set({ toastMessage: noPathFoundReason });
    }

    let eventsPerFrame = get().eventsPerFrame;
    if (isAutoSpeed) {
      const maxEvents = compRun
        ? Math.max(run.edgeIds.length, compRun.edgeIds.length)
        : run.edgeIds.length;
      eventsPerFrame = Math.max(1, Math.min(3000, Math.ceil(maxEvents / 600)));
    }

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (prefersReducedMotion) {
      set({
        graphRun: run,
        compareRun: compRun,
        finalPath,
        finalPathProgress: 1.0,
        noPathFoundReason,
        playbackIndex: run.edgeIds.length,
        comparePlaybackIndex: compRun ? compRun.edgeIds.length : 0,
        pathRevealProgress: 1.0,
        comparePathRevealProgress: 1.0,
        elapsedTimeMs: run.runtimeMs,
        compareElapsedTimeMs: compRun ? compRun.runtimeMs : 0,
        primaryCompleted: true,
        compareCompleted: true,
        isPlaying: false,
        status: 'completed',
        eventsPerFrame,
      });
    } else {
      set({
        graphRun: run,
        compareRun: compRun,
        finalPath,
        finalPathProgress: 0,
        noPathFoundReason,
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
        eventsPerFrame,
      });
    }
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

  darkMode: false,
  setDarkMode: (darkMode) => {
    if (typeof document !== 'undefined') {
      if (darkMode) {
        document.documentElement.classList.add('dark');
        localStorage.setItem('theme', 'dark');
      } else {
        document.documentElement.classList.remove('dark');
        localStorage.setItem('theme', 'light');
      }
    }
    set({ darkMode });
  },
  toggleDarkMode: () =>
    set((state) => {
      const next = !state.darkMode;
      if (typeof document !== 'undefined') {
        if (next) {
          document.documentElement.classList.add('dark');
          localStorage.setItem('theme', 'dark');
        } else {
          document.documentElement.classList.remove('dark');
          localStorage.setItem('theme', 'light');
        }
      }
      return { darkMode: next };
    }),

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
      startCoord: null,
      endCoord: null,
      startPoint: null,
      endPoint: null,
      startNodeId: null,
      endNodeId: null,
      currentStep: 0,
      totalSteps: 0,
      playbackIndex: 0,
      comparePlaybackIndex: 0,
      pathRevealProgress: 0,
      comparePathRevealProgress: 0,
      elapsedTimeMs: 0,
      compareElapsedTimeMs: 0,
      primaryCompleted: false,
      compareCompleted: false,
      finalPath: null,
      finalPathProgress: 0,
      noPathFoundReason: null,
      isPlaying: false,
      simulationResult: null,
      graphRun: null,
      compareRun: null,
    }),
}));
