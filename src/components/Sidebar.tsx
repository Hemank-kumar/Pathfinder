'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { useSimStore } from '@/store/useSimStore';
import {
  ExplorationDirection,
  ExplorationMode,
  PlaybackDurationPreset,
  RecordingLevel,
  RoutingObjective,
  TravelProfile,
} from '@/domain/types';
import { getAlgorithmCapability } from '@/domain/routing/registry';
import { getDirectionSupport } from '@/domain/routing/directionSupport';
import { computeDirectionalProgress } from '@/domain/routing/edgeExplorationState';
import {
  evaluatePostBoxLoad,
  isCoordInsideBounds,
} from '@/domain/routing/boxOrchestration';
import { generateTurnByTurnInstructions } from '@/domain/routing/turnByTurn';
import { HIGHWAY_TYPES } from '@/lib/data/buildGraph';
import { AlgorithmId } from '@/lib/algorithms/types';
import { GraphAlgorithmId, GraphRun } from '@/lib/algorithms/graphVersions';
import { createBBoxFromCenter } from '@/lib/data/geo';
import {
  Card,
  Button,
  Select,
  Slider,
  Toggle,
  Badge,
  Spinner,
  SegmentedControl,
} from '@/components/ui';
import {
  Square,
  Crosshair,
  Play,
  AlertCircle,
  Columns2,
  Route,
  Download,
  RotateCcw,
  FastForward,
  CheckCircle2,
} from 'lucide-react';

const ALT_DOT_COLORS = [
  '#10b981', // Best Route
  '#3b82f6', // Alternative 1
  '#f97316', // Alternative 2
  '#a855f7', // Alternative 3
  '#14b8a6', // Alternative 4+
  '#ec4899',
  '#84cc16',
  '#0ea5e9',
  '#eab308',
  '#64748b',
];

function formatDurationSec(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0s';
  if (seconds < 60) return `${Math.round(seconds)}s`;
  const mins = Math.floor(seconds / 60);
  const rem = Math.round(seconds % 60);
  return `${mins}m ${rem}s`;
}

function buildOptimalityExplanation(
  algoId: GraphAlgorithmId,
  objective: RoutingObjective,
  explorationMode: ExplorationMode,
  run: GraphRun
): string {
  if (explorationMode === 'full_network' || algoId === 'full_bfs' || algoId === 'full_dfs') {
    return run.pathEdges.length > 0
      ? 'Full Network Exploration traversed every reachable eligible street under the selected profile while preserving the proven optimal route.'
      : 'Full Network Sweep explored every reachable eligible street in the connected component starting from Start.';
  }

  const cap = getAlgorithmCapability(algoId);
  if (objective === 'fewest_hops' || algoId === 'bfs' || algoId === 'bidirectional_bfs') {
    return 'Minimum-hop (unweighted) search: guarantees the fewest traversed road segments, NOT minimum physical distance or travel time.';
  }
  if (algoId === 'dfs') {
    return 'Depth-First Search demonstrates reachability along street corridors and does NOT guarantee shortest distance, minimum time, or fewest hops.';
  }
  if (algoId === 'greedy') {
    return 'Greedy Best-First expands edges closest to the goal heuristically and does NOT guarantee an optimal shortest or fastest route.';
  }
  if (algoId === 'weighted_astar') {
    return 'Bounded suboptimal search (ε = 1.5): guaranteed within 1.5× of optimal route cost, trading strict optimality for fewer expansions.';
  }
  if (cap.optimalityGuarantee === 'optimal') {
    if (algoId.startsWith('bidirectional')) {
      return objective === 'fastest'
        ? 'Mathematically optimal fastest-time route: bidirectional search continued until forward + reverse minimum lower bounds met or exceeded best complete path cost μ.'
        : 'Mathematically optimal shortest-distance route: bidirectional search continued until forward + reverse minimum lower bounds met or exceeded best complete path cost μ.';
    }
    return objective === 'fastest'
      ? 'Mathematically optimal fastest-time route under speed limits, one-ways, access profile, and turn restrictions.'
      : 'Mathematically optimal shortest-distance route under physical road lengths, one-ways, access profile, and turn restrictions.';
  }
  return 'Heuristic exploration result under current travel profile and topology constraints.';
}

function downloadFile(filename: string, content: string, mime: string) {
  if (typeof document === 'undefined') return;
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function Sidebar() {
  const center = useSimStore((s) => s.center);
  const status = useSimStore((s) => s.status);
  const bounds = useSimStore((s) => s.bounds);
  const startCoord = useSimStore((s) => s.startCoord);
  const endCoord = useSimStore((s) => s.endCoord);
  const startNodeId = useSimStore((s) => s.startNodeId);
  const endNodeId = useSimStore((s) => s.endNodeId);
  const startSnapInfo = useSimStore((s) => s.startSnapInfo);
  const endSnapInfo = useSimStore((s) => s.endSnapInfo);
  const algorithm = useSimStore((s) => s.algorithm);
  const setAlgorithm = useSimStore((s) => s.setAlgorithm);
  const resetSimulation = useSimStore((s) => s.resetSimulation);

  // Graph, Profile & Modes
  const roadGraph = useSimStore((s) => s.roadGraph);
  const routingObjective = useSimStore((s) => s.routingObjective);
  const setRoutingObjective = useSimStore((s) => s.setRoutingObjective);
  const travelProfile = useSimStore((s) => s.travelProfile);
  const setTravelProfile = useSimStore((s) => s.setTravelProfile);

  const explorationMode = useSimStore((s) => s.explorationMode);
  const setExplorationMode = useSimStore((s) => s.setExplorationMode);
  const extendedExplorationPercent = useSimStore((s) => s.extendedExplorationPercent);
  const setExtendedExplorationPercent = useSimStore((s) => s.setExtendedExplorationPercent);
  const fullSweepMode = useSimStore((s) => s.fullSweepMode);
  const setFullSweepMode = useSimStore((s) => s.setFullSweepMode);
  const fullSweepVariant = useSimStore((s) => s.fullSweepVariant);
  const setFullSweepVariant = useSimStore((s) => s.setFullSweepVariant);
  const sweepAutoCompactNote = useSimStore((s) => s.sweepAutoCompactNote);
  const explorationDirection = useSimStore((s) => s.explorationDirection);
  const setExplorationDirection = useSimStore((s) => s.setExplorationDirection);
  const recordingLevel = useSimStore((s) => s.recordingLevel);
  const setRecordingLevel = useSimStore((s) => s.setRecordingLevel);

  // Alternatives & Visualization
  const alternativeCount = useSimStore((s) => s.alternativeCount);
  const setAlternativeCount = useSimStore((s) => s.setAlternativeCount);
  const diversityFilter = useSimStore((s) => s.diversityFilter);
  const setDiversityFilter = useSimStore((s) => s.setDiversityFilter);
  const selectedAlternativeIndex = useSimStore((s) => s.selectedAlternativeIndex);
  const setSelectedAlternativeIndex = useSimStore((s) => s.setSelectedAlternativeIndex);
  const isolateSelectedAlternative = useSimStore((s) => s.isolateSelectedAlternative);
  const setIsolateSelectedAlternative = useSimStore((s) => s.setIsolateSelectedAlternative);
  const exploredOpacity = useSimStore((s) => s.exploredOpacity);
  const setExploredOpacity = useSimStore((s) => s.setExploredOpacity);
  const showExploredRoads = useSimStore((s) => s.showExploredRoads);
  const setShowExploredRoads = useSimStore((s) => s.setShowExploredRoads);
  const showAlternativeRoutes = useSimStore((s) => s.showAlternativeRoutes);
  const setShowAlternativeRoutes = useSimStore((s) => s.setShowAlternativeRoutes);
  const colorBlindPalette = useSimStore((s) => s.colorBlindPalette);
  const toggleColorBlindPalette = useSimStore((s) => s.toggleColorBlindPalette);

  // Playback timing & FPS
  const durationPreset = useSimStore((s) => s.durationPreset);
  const setDurationPreset = useSimStore((s) => s.setDurationPreset);
  const customDurationSec = useSimStore((s) => s.customDurationSec);
  const setCustomDurationSec = useSimStore((s) => s.setCustomDurationSec);
  const speedMultiplier = useSimStore((s) => s.speedMultiplier);
  const setSpeedMultiplier = useSimStore((s) => s.setSpeedMultiplier);
  const eventsPerFrame = useSimStore((s) => s.eventsPerFrame);
  const setEventsPerFrame = useSimStore((s) => s.setEventsPerFrame);
  const isAutoSpeed = useSimStore((s) => s.isAutoSpeed);
  const setIsAutoSpeed = useSimStore((s) => s.setIsAutoSpeed);
  const liveFps = useSimStore((s) => s.liveFps);
  const networkFetchMs = useSimStore((s) => s.networkFetchMs);
  const graphBuildMs = useSimStore((s) => s.graphBuildMs);

  // Execution & Inspector
  const jobLifecycle = useSimStore((s) => s.jobLifecycle);
  const cancelRoadFetch = useSimStore((s) => s.cancelRoadFetch);
  const cancelComputation = useSimStore((s) => s.cancelComputation);
  const inspectedNode = useSimStore((s) => s.inspectedNode);
  const inspectedEdge = useSimStore((s) => s.inspectedEdge);
  const graphRun = useSimStore((s) => s.graphRun);
  const runGraphSearch = useSimStore((s) => s.runGraphSearch);
  const skipToResult = useSimStore((s) => s.skipToResult);
  const setPlaybackIndex = useSimStore((s) => s.setPlaybackIndex);
  const setStatus = useSimStore((s) => s.setStatus);

  // Compare Mode
  const compareMode = useSimStore((s) => s.compareMode);
  const setCompareMode = useSimStore((s) => s.setCompareMode);
  const compareAlgorithm = useSimStore((s) => s.compareAlgorithm);
  const setCompareAlgorithm = useSimStore((s) => s.setCompareAlgorithm);
  const compareRun = useSimStore((s) => s.compareRun);
  const playbackIndex = useSimStore((s) => s.playbackIndex);
  const elapsedTimeMs = useSimStore((s) => s.elapsedTimeMs);
  const compareElapsedTimeMs = useSimStore((s) => s.compareElapsedTimeMs);
  const primaryCompleted = useSimStore((s) => s.primaryCompleted);
  const compareCompleted = useSimStore((s) => s.compareCompleted);

  // Box & Region State
  const isDrawingBox = useSimStore((s) => s.isDrawingBox);
  const setIsDrawingBox = useSimStore((s) => s.setIsDrawingBox);
  const fetchRoadsForBounds = useSimStore((s) => s.fetchRoadsForBounds);
  const expandBounds = useSimStore((s) => s.expandBounds);
  const fitBoundsToEndpoints = useSimStore((s) => s.fitBoundsToEndpoints);
  const placementTarget = useSimStore((s) => s.placementTarget);
  const setPlacementTarget = useSimStore((s) => s.setPlacementTarget);
  const loadStage = useSimStore((s) => s.loadStage);
  const loadStageDetail = useSimStore((s) => s.loadStageDetail);
  const retryLastRoadFetch = useSimStore((s) => s.retryLastRoadFetch);
  const retryCountdownSec = useSimStore((s) => s.retryCountdownSec);
  const lastRoadWarnings = useSimStore((s) => s.lastRoadWarnings);
  const activeRegionLabel = useSimStore((s) => s.activeRegionLabel);
  const snapEndpointsIntoBox = useSimStore((s) => s.snapEndpointsIntoBox);
  const exploreCurrentBox = useSimStore((s) => s.exploreCurrentBox);
  const compareOnCurrentBox = useSimStore((s) => s.compareOnCurrentBox);

  const errorMessage = useSimStore((s) => s.errorMessage);
  const setErrorMessage = useSimStore((s) => s.setErrorMessage);
  const setToastMessage = useSimStore((s) => s.setToastMessage);
  const streetExplorationOnly = useSimStore((s) => s.streetExplorationOnly);
  const setStreetExplorationOnly = useSimStore((s) => s.setStreetExplorationOnly);
  const finalPath = useSimStore((s) => s.finalPath);
  const showFinalPath = useSimStore((s) => s.showFinalPath);
  const setShowFinalPath = useSimStore((s) => s.setShowFinalPath);
  const noPathFoundReason = useSimStore((s) => s.noPathFoundReason);

  const [pausedFeedIdx, setPausedFeedIdx] = useState<number | null>(null);

  const isBusy = status === 'loading_roads' || status === 'rasterizing';
  const effectiveAlgoId: GraphAlgorithmId = fullSweepMode
    ? fullSweepVariant
    : (algorithm as GraphAlgorithmId);
  const dirSupport = getDirectionSupport(effectiveAlgoId, fullSweepMode);
  const effectiveDirection: ExplorationDirection =
    effectiveAlgoId === 'bidirectional_astar' ||
    effectiveAlgoId === 'bidirectional_dijkstra' ||
    effectiveAlgoId === 'bidirectional_bfs'
      ? 'bidirectional'
      : explorationDirection;
  const isCurrentDirectionSupported = dirSupport[effectiveDirection];

  const isFullSweepOrFullNetwork = fullSweepMode || explorationMode === 'full_network';
  const hasOutsideEndpoint =
    Boolean(bounds) &&
    ((startCoord !== null && !isCoordInsideBounds(startCoord, bounds)) ||
      (!isFullSweepOrFullNetwork && endCoord !== null && !isCoordInsideBounds(endCoord, bounds)));

  // Persistent explicit lifecycle status badge label
  const detailedStatusLabel = (() => {
    if (loadStage === 'querying_overpass' || status === 'loading_roads') return 'Loading road network';
    if (loadStage === 'building_graph' || status === 'rasterizing') return 'Building graph';
    if (jobLifecycle === 'computing') return 'Computing search';
    if (jobLifecycle === 'cancelled') return 'Cancelled';
    if (status === 'running' && graphRun) {
      const optAt = graphRun.optimalEstablishedAtEvent;
      if (optAt !== undefined && optAt >= 0 && playbackIndex >= optAt && graphRun.edgeIds.length > optAt) {
        return explorationMode === 'full_network'
          ? 'Exploring full reachable network (optimal route preserved)'
          : 'Optimal route established — continuing extended exploration';
      }
      if (
        graphRun.candidateRoutes &&
        graphRun.candidateRoutes.some((c) => c.eventIndex <= playbackIndex)
      ) {
        return 'Candidate route found — refining optimality';
      }
      return 'Exploring network';
    }
    if (status === 'completed' && graphRun) {
      return graphRun.found ? 'Completed' : 'No valid route';
    }
    if (status === 'paused') return 'Paused';
    if (roadGraph) return 'Ready';
    return 'Idle — load a region or click map';
  })();

  const runDisabledReason = (() => {
    if (isBusy) return loadStageDetail || 'Fetching and building road graph…';
    if (jobLifecycle === 'computing') return 'Computing path in Web Worker…';
    if (status === 'running') return 'Simulation playback running…';
    if (!isCurrentDirectionSupported) {
      return (
        dirSupport.reasons[effectiveDirection] ||
        'Selected exploration direction is unsupported for this algorithm.'
      );
    }
    if (!startCoord) return 'Place a Start point on the map to run.';
    if (!isFullSweepOrFullNetwork && !endCoord) return 'Place a Destination point on the map to run.';
    if (bounds && hasOutsideEndpoint) {
      return 'Endpoint(s) sit outside loaded box — snap into box or Run to auto-expand.';
    }
    return null;
  })();

  const handleUseCurrentView = async () => {
    setIsDrawingBox(false);
    const bbox = createBBoxFromCenter({ lat: center[0], lng: center[1] }, 950);
    const hadEndpoints = Boolean(startCoord || endCoord);
    const ok = await fetchRoadsForBounds(bbox, { preserveEndpoints: hadEndpoints });
    const postState = useSimStore.getState();
    const evalRes = evaluatePostBoxLoad({
      fetchOk: ok,
      graphNodeCount: postState.roadGraph?.nodeCount ?? 0,
      startCoord: postState.startCoord,
      endCoord: postState.endCoord,
      startNodeId: postState.startNodeId,
      endNodeId: postState.endNodeId,
      bounds: postState.bounds,
      fullSweepMode: postState.fullSweepMode,
    });
    if (evalRes.autoRun) {
      postState.runGraphSearch();
    } else if (evalRes.hint) {
      setToastMessage(evalRes.hint);
    }
  };

  const handleToggleDrawBox = () => {
    setIsDrawingBox(!isDrawingBox);
    if (!isDrawingBox) setErrorMessage(null);
  };

  const handleRunRoadGraphSearch = () => {
    if (!startCoord || (!isFullSweepOrFullNetwork && !endCoord)) {
      setErrorMessage(
        isFullSweepOrFullNetwork
          ? 'Please click the map to set a Start point for network exploration.'
          : 'Please click the map to set both Start and Destination points.'
      );
      return;
    }
    setErrorMessage(null);
    runGraphSearch();
  };

  const handleReplay = () => {
    if (!graphRun) return;
    setPlaybackIndex(0);
    if (compareMode && compareRun) {
      useSimStore.getState().setComparePlaybackIndex(0);
    }
    useSimStore.setState({
      elapsedTimeMs: 0,
      compareElapsedTimeMs: 0,
      primaryCompleted: false,
      compareCompleted: false,
      pathRevealProgress: 0,
      comparePathRevealProgress: 0,
      isPlaying: true,
      status: 'running',
    });
  };

  const handleExportJson = () => {
    if (!graphRun) return;
    const payload = {
      exportedAt: new Date().toISOString(),
      algorithm: effectiveAlgoId,
      explorationMode,
      explorationDirection: effectiveDirection,
      routingObjective,
      travelProfile,
      found: graphRun.found,
      distanceMeters: graphRun.distanceMeters,
      travelTimeSeconds: graphRun.travelTimeSeconds,
      pathEdgeCount: graphRun.pathEdges.length,
      recordedEventCount: graphRun.edgeIds.length,
      exploredUniqueEdgeCount: graphRun.exploredEdgeCount,
      visitedNodeCount: graphRun.visitedNodeCount,
      reachableNodeCount: graphRun.reachableNodeCount ?? null,
      reachableEdgeCount: graphRun.reachableEdgeCount ?? null,
      networkCoveragePercent: graphRun.networkCoveragePercent ?? null,
      timings: {
        networkFetchMs,
        graphBuildMs,
        computeRuntimeMs: graphRun.runtimeMs,
        alternativesRuntimeMs: graphRun.alternativesRuntimeMs ?? 0,
        activePlaybackMs: elapsedTimeMs,
      },
      alternatives: (graphRun.alternativePaths ?? []).map((a, idx) => ({
        rank: idx + 1,
        distanceMeters: a.distanceMeters,
        travelTimeSeconds: a.travelTimeSeconds,
        percentDiff: a.percentDiff ?? 0,
        sharedEdgeOverlapPercent: a.sharedEdgeOverlapPercent ?? 100,
        selectionKind: a.selectionKind ?? 'exact_k_shortest',
        edgeCount: a.pathEdges.length,
      })),
    };
    downloadFile('pathfinder-result.json', JSON.stringify(payload, null, 2), 'application/json');
  };

  const handleExportCsv = () => {
    if (!graphRun) return;
    const headers = [
      'algorithm',
      'exploration_mode',
      'direction',
      'objective',
      'profile',
      'found',
      'distance_meters',
      'travel_time_sec',
      'path_segments',
      'recorded_events',
      'explored_unique_edges',
      'visited_nodes',
      'reachable_edges',
      'coverage_percent',
      'compute_ms',
      'playback_ms',
    ];
    const row = [
      effectiveAlgoId,
      explorationMode,
      effectiveDirection,
      routingObjective,
      travelProfile,
      String(graphRun.found),
      graphRun.distanceMeters.toFixed(2),
      graphRun.travelTimeSeconds.toFixed(2),
      String(graphRun.pathEdges.length),
      String(graphRun.edgeIds.length),
      String(graphRun.exploredEdgeCount),
      String(graphRun.visitedNodeCount),
      String(graphRun.reachableEdgeCount ?? ''),
      String(graphRun.networkCoveragePercent ?? ''),
      graphRun.runtimeMs.toFixed(2),
      elapsedTimeMs.toFixed(1),
    ];
    downloadFile('pathfinder-result.csv', `${headers.join(',')}\n${row.join(',')}\n`, 'text/csv');
  };

  const explorationFeed = useMemo(() => {
    if (!roadGraph || !graphRun || graphRun.edgeIds.length === 0) return null;
    const totalEvents = graphRun.edgeIds.length;
    const activeCount =
      pausedFeedIdx !== null
        ? Math.min(pausedFeedIdx, totalEvents)
        : Math.min(playbackIndex, totalEvents);
    const totalGraphEdges = Math.max(1, roadGraph.edgeCount);
    const pctGraph = Math.min(
      100,
      Math.round((Math.min(activeCount, graphRun.exploredEdgeCount) / totalGraphEdges) * 100)
    );
    const openFrontierSize =
      status === 'completed' || activeCount >= totalEvents ? 0 : Math.min(50, activeCount);

    const dirs = graphRun.directions;
    const gCosts = graphRun.gCosts;
    const fCosts = graphRun.fCosts;
    const fallbackReverse = graphRun.explorationDirection === 'reverse';

    const recentItems: Array<{
      eventIdx: number;
      edgeId: number;
      name: string;
      highway: string;
      lengthMeters: number;
      isReverse: boolean;
      gCost: number;
      fCost: number;
    }> = [];

    for (let i = activeCount - 1; i >= 0 && recentItems.length < 50; i--) {
      const eid = graphRun.edgeIds[i];
      if (eid < 0 || eid >= roadGraph.edgeCount) continue;
      const hwCode = roadGraph.edgeHighwayCodes?.[eid] ?? 20;
      const hwName = HIGHWAY_TYPES[hwCode] ?? 'road';
      const isRev = dirs ? dirs[i] === 1 : fallbackReverse;
      recentItems.push({
        eventIdx: i,
        edgeId: eid,
        name: roadGraph.edgeNames?.[eid]?.trim() || 'Unnamed street',
        highway: hwName.replace(/_/g, ' '),
        lengthMeters: Math.round(roadGraph.edgeLengths[eid] ?? 0),
        isReverse: isRev,
        gCost: gCosts ? gCosts[i] : 0,
        fCost: fCosts ? fCosts[i] : 0,
      });
    }

    const dirProgress = computeDirectionalProgress(graphRun, activeCount);
    const activeDirection = graphRun.explorationDirection ?? 'forward';
    const metInMiddle =
      activeDirection === 'bidirectional' &&
      graphRun.found &&
      graphRun.meetingNode !== undefined &&
      graphRun.meetingNode >= 0 &&
      activeCount >= totalEvents;

    // Track current best candidate at current playback index
    let currentBestCandidate = null;
    if (graphRun.candidateRoutes && graphRun.candidateRoutes.length > 0) {
      for (let i = graphRun.candidateRoutes.length - 1; i >= 0; i--) {
        if (graphRun.candidateRoutes[i].eventIndex <= activeCount) {
          currentBestCandidate = graphRun.candidateRoutes[i];
          break;
        }
      }
    }

    return {
      activeCount,
      totalEvents,
      pctGraph,
      openFrontierSize,
      activeDirection,
      dirProgress,
      metInMiddle,
      currentBestCandidate,
      candidateCount: graphRun.candidateRoutes?.length ?? 0,
      headItem: recentItems[0] ?? null,
      recentItems,
    };
  }, [roadGraph, graphRun, playbackIndex, pausedFeedIdx, status]);

  const turnInstructions = useMemo(() => {
    if (
      !roadGraph ||
      !finalPath ||
      finalPath.kind !== 'road' ||
      !graphRun?.found ||
      finalPath.pathEdges.length === 0
    ) {
      return [];
    }
    return generateTurnByTurnInstructions(roadGraph, finalPath.pathEdges, travelProfile);
  }, [roadGraph, finalPath, graphRun, travelProfile]);

  const comparePrimaryEdges = graphRun ? graphRun.exploredEdgeCount : 0;
  const compareSecondaryEdges = compareRun ? compareRun.exploredEdgeCount : 0;
  const comparePrimaryNodes = graphRun ? graphRun.visitedNodeCount : 0;
  const compareSecondaryNodes = compareRun ? compareRun.visitedNodeCount : 0;
  const comparePrimaryDist = graphRun ? graphRun.distanceMeters : 0;
  const compareSecondaryDist = compareRun ? compareRun.distanceMeters : 0;
  const comparePrimaryTime = graphRun ? graphRun.runtimeMs : 0;
  const compareSecondaryTime = compareRun ? compareRun.runtimeMs : 0;

  return (
    <aside
      aria-label="Simulation controls and settings"
      className="w-[356px] max-w-full h-full bg-surface border-l border-line flex flex-col shrink-0 select-none overflow-hidden"
    >
      {/* Header & Persistent Lifecycle Status */}
      <div className="px-4 py-3 border-b border-line shrink-0 space-y-2 bg-surface">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-fg-muted">
            <Route size={14} className="text-primary" />
            <span>Street Network</span>
          </div>
          {bounds && roadGraph && !isBusy ? (
            <Badge variant="neutral" className="text-[10px] font-mono">
              Area ready
            </Badge>
          ) : (
            <Link
              href="/sandbox"
              className="text-[10px] text-fg-subtle hover:text-fg underline underline-offset-2"
            >
              Grid Lab &rarr;
            </Link>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 px-2 py-1 rounded bg-surface-2 border border-line text-[11px]">
          <span className="font-medium text-fg break-words">
            Routing on OSM road graph — not a grid
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={streetExplorationOnly}
            aria-label="Street exploration mode"
            onClick={() => setStreetExplorationOnly(!streetExplorationOnly)}
            className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border transition-colors shrink-0 ${
              streetExplorationOnly
                ? 'bg-primary text-primary-fg border-primary'
                : 'bg-surface text-fg-muted border-line'
            }`}
          >
            OSM Streets
          </button>
        </div>

        {/* Persistent Full-Text Status Indicator (never truncated) */}
        <div
          role="status"
          aria-live="polite"
          className="px-2.5 py-1.5 rounded-md bg-surface-2 border border-line text-xs font-medium text-fg flex items-start gap-2"
        >
          <span className="w-2 h-2 rounded-full bg-primary shrink-0 mt-1" />
          <span className="leading-snug break-words whitespace-normal">{detailedStatusLabel}</span>
        </div>
      </div>

      {/* Main Scrollable 10-Section Control & Result Stack */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {/* Actionable Error & Rate-Limit Countdown Banner */}
        {errorMessage && (
          <div
            role="alert"
            className="p-3 bg-danger-bg border border-danger/30 rounded-md text-xs text-danger space-y-2"
          >
            <div className="flex items-start gap-2">
              <AlertCircle size={15} className="shrink-0 mt-0.5" />
              <div className="flex-1 space-y-1">
                <p className="leading-snug font-medium break-words whitespace-normal">
                  {errorMessage}
                </p>
                {retryCountdownSec > 0 ? (
                  <p className="text-[11px] font-mono text-warning leading-snug">
                    Cooldown active — automatic retry available in {retryCountdownSec}s.
                  </p>
                ) : (
                  <p className="text-[11px] text-fg-muted leading-snug">
                    Cached regional data remains usable if already loaded. You can retry or select a smaller box.
                  </p>
                )}
              </div>
              <button
                type="button"
                aria-label="Dismiss error"
                onClick={() => setErrorMessage(null)}
                className="text-danger hover:opacity-75 text-xs font-bold shrink-0"
              >
                ×
              </button>
            </div>
            {(bounds || loadStage === 'error') && (
              <div className="flex items-center gap-2 pt-1">
                <Button
                  variant="secondary"
                  className="h-7 px-2.5 text-[11px]"
                  disabled={retryCountdownSec > 0 || isBusy}
                  onClick={() => void retryLastRoadFetch()}
                >
                  {retryCountdownSec > 0 ? `Retry in ${retryCountdownSec}s` : 'Retry road load'}
                </Button>
              </div>
            )}
          </div>
        )}

        {/* Section 1: Select Region */}
        <Card
          title="1. Select Region"
          description={activeRegionLabel || loadStageDetail || 'Select bounding box or current map view'}
        >
          <div className="space-y-2">
            {(isBusy || loadStage === 'ready') && loadStageDetail && (
              <div className="px-2 py-1 rounded bg-surface-2 border border-line text-[11px] flex flex-wrap items-center justify-between gap-1">
                <span className="text-fg-muted">Status:</span>
                <span className="font-mono text-fg font-medium break-words">{loadStageDetail}</span>
              </div>
            )}

            {lastRoadWarnings.length > 0 && (
              <div className="p-2 rounded bg-warning-bg border border-warning/25 text-[11px] text-warning space-y-1">
                {lastRoadWarnings.map((w, idx) => (
                  <p key={idx} className="leading-snug break-words whitespace-normal">
                    {w}
                  </p>
                ))}
              </div>
            )}

            <Button
              variant="secondary"
              fullWidth
              leadingIcon={<Crosshair size={15} />}
              disabled={isBusy || status === 'running'}
              onClick={handleUseCurrentView}
            >
              Use map view (~1.2 km²)
            </Button>

            <Button
              variant={isDrawingBox ? 'primary' : 'secondary'}
              fullWidth
              leadingIcon={<Square size={15} />}
              disabled={isBusy || status === 'running'}
              onClick={handleToggleDrawBox}
            >
              {isDrawingBox ? 'Drag box or click 2 corners (Esc cancels)' : 'Draw custom rectangle (B)'}
            </Button>

            {bounds && (
              <div className="grid grid-cols-2 gap-1.5">
                <Button
                  variant="secondary"
                  disabled={isBusy || status === 'running'}
                  onClick={() => void expandBounds(1.5)}
                >
                  Expand (+50%)
                </Button>
                <Button
                  variant="secondary"
                  disabled={isBusy || status === 'running' || !startCoord || !endCoord}
                  onClick={() => void fitBoundsToEndpoints()}
                >
                  Fit Start–End
                </Button>
              </div>
            )}

            <Button
              variant="primary"
              fullWidth
              disabled={isBusy || status === 'running'}
              onClick={() => void exploreCurrentBox()}
            >
              Explore this box
            </Button>

            {isBusy && (
              <Button variant="ghost" fullWidth onClick={cancelRoadFetch}>
                Cancel road load
              </Button>
            )}

            {!bounds && !isBusy && (
              <Link
                href="/datasets"
                className="block text-center text-[11px] text-fg-muted hover:text-fg underline underline-offset-2 pt-1"
              >
                Or load an offline bundled dataset
              </Link>
            )}
          </div>
        </Card>

        {/* Section 2: Start and Destination */}
        <Card
          title="2. Start and Destination"
          description="Click map to place endpoints & inspect nearest snapped street"
        >
          <div className="space-y-2 text-xs">
            <SegmentedControl<'auto' | 'start' | 'end'>
              size="sm"
              value={placementTarget}
              onChange={setPlacementTarget}
              options={[
                { value: 'auto', label: 'Auto' },
                { value: 'start', label: 'Set Start' },
                { value: 'end', label: 'Set End' },
              ]}
            />

            <div className="p-2 rounded-md bg-surface-2 border border-line space-y-1">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-[var(--viz-start)] shrink-0" />
                  <span className="font-medium text-fg">Start</span>
                </div>
                <span className="font-mono text-[11px] text-fg-subtle">
                  {startCoord ? `${startCoord.lat.toFixed(4)}, ${startCoord.lng.toFixed(4)}` : 'Not set'}
                </span>
              </div>
              {startSnapInfo && (
                <div className="text-[10px] text-fg-muted font-mono break-words pl-4">
                  Snapped ({Math.round(startSnapInfo.distanceMeters)}m): {startSnapInfo.streetName || 'Intersection'} [{startSnapInfo.snappedCoord.lat.toFixed(4)}, {startSnapInfo.snappedCoord.lng.toFixed(4)}]
                </div>
              )}
            </div>

            <div className="p-2 rounded-md bg-surface-2 border border-line space-y-1">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-[var(--viz-end)] shrink-0" />
                  <span className="font-medium text-fg">Destination</span>
                </div>
                <span className="font-mono text-[11px] text-fg-subtle">
                  {endCoord ? `${endCoord.lat.toFixed(4)}, ${endCoord.lng.toFixed(4)}` : 'Not set'}
                </span>
              </div>
              {endSnapInfo && (
                <div className="text-[10px] text-fg-muted font-mono break-words pl-4">
                  Snapped ({Math.round(endSnapInfo.distanceMeters)}m): {endSnapInfo.streetName || 'Intersection'} [{endSnapInfo.snappedCoord.lat.toFixed(4)}, {endSnapInfo.snappedCoord.lng.toFixed(4)}]
                </div>
              )}
            </div>

            {(startCoord || endCoord) && (
              <div className="space-y-1.5">
                {hasOutsideEndpoint && (
                  <div className="p-2 rounded bg-warning-bg border border-warning/25 text-[11px] text-warning space-y-1.5">
                    <p className="leading-snug">
                      One or more pins sit outside the loaded box bounds.
                    </p>
                    <Button
                      variant="secondary"
                      className="h-7 px-2.5 text-[11px]"
                      fullWidth
                      disabled={isBusy || status === 'running'}
                      onClick={() => snapEndpointsIntoBox()}
                    >
                      Snap endpoints into box
                    </Button>
                  </div>
                )}

                <Button
                  variant="ghost"
                  fullWidth
                  disabled={status === 'running'}
                  onClick={resetSimulation}
                >
                  Clear points
                </Button>
              </div>
            )}
          </div>
        </Card>

        {/* Section 3: Travel Profile */}
        <Card title="3. Travel Profile" description="Filter legal ways, speeds, and one-way rules">
          <SegmentedControl<TravelProfile>
            size="sm"
            value={travelProfile}
            onChange={(val) => setTravelProfile(val)}
            options={[
              { value: 'driving', label: 'Drive' },
              { value: 'cycling', label: 'Bike' },
              { value: 'walking', label: 'Walk' },
            ]}
          />
        </Card>

        {/* Section 4: Algorithm */}
        <Card title="4. Algorithm" description="Routing solver & directional strategy">
          <div className="space-y-3">
            {!fullSweepMode && (
              <Select
                label="Search algorithm"
                value={algorithm}
                onChange={(e) => setAlgorithm(e.target.value as AlgorithmId)}
                options={[
                  { value: 'astar', label: 'A* Search (Heuristic Directed, Optimal)' },
                  { value: 'dijkstra', label: "Dijkstra's Algorithm (Uniform Cost, Optimal)" },
                  { value: 'bidirectional_astar', label: 'Bidirectional A* (Start ⇄ End, Optimal)' },
                  { value: 'bidirectional_dijkstra', label: 'Bidirectional Dijkstra (Start ⇄ End, Optimal)' },
                  { value: 'weighted_astar', label: 'Weighted A* (Bounded 1.5x, Suboptimal)' },
                  { value: 'yens_k_shortest', label: "Yen's K-Shortest Paths (Top K Optimal)" },
                  { value: 'bfs', label: 'Breadth-First Search (Minimum-Hop, Unweighted)' },
                  { value: 'bidirectional_bfs', label: 'Bidirectional BFS (Minimum-Hop, Unweighted)' },
                  { value: 'greedy', label: 'Greedy Best-First (Heuristic Only, Not Optimal)' },
                  { value: 'dfs', label: 'Depth-First Search (Reachability Demo, Not Optimal)' },
                ]}
              />
            )}

            <div className="space-y-1.5">
              <span className="text-xs font-medium text-fg block">Exploration Direction</span>
              <div
                role="radiogroup"
                aria-label="Exploration Direction"
                className="grid grid-cols-3 gap-1 p-1 rounded-md bg-surface-2 border border-line"
              >
                {(
                  [
                    { id: 'forward', label: 'Forward', hint: 'Forward (Start → End)' },
                    { id: 'reverse', label: 'Reverse', hint: 'Reverse (End → Start)' },
                    { id: 'bidirectional', label: 'Bi-Dir', hint: 'Bidirectional (Start ⇄ End)' },
                  ] as const
                ).map((opt) => {
                  const supported = dirSupport[opt.id];
                  const active = effectiveDirection === opt.id;
                  const reason = dirSupport.reasons[opt.id];
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      disabled={!supported}
                      title={!supported ? reason || `${opt.hint} unsupported` : opt.hint}
                      onClick={() => setExplorationDirection(opt.id)}
                      className={`py-1.5 px-1.5 rounded text-[11px] font-medium transition-colors ${
                        active
                          ? 'bg-primary text-primary-fg shadow-xs'
                          : supported
                          ? 'text-fg-muted hover:text-fg hover:bg-surface'
                          : 'text-fg-subtle/40 cursor-not-allowed line-through'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
              {!isCurrentDirectionSupported && (
                <p className="text-[11px] text-warning bg-warning-bg border border-warning/20 rounded px-2 py-1 leading-snug">
                  {dirSupport.reasons[effectiveDirection]}
                </p>
              )}
            </div>

            {!fullSweepMode && (
              <div className="pt-1 border-t border-line space-y-2">
                <Toggle
                  label="Compare mode"
                  description="Synchronized side-by-side maps"
                  checked={compareMode}
                  onChange={setCompareMode}
                />

                {compareMode && (
                  <div className="pl-2 pt-1 border-l-2 border-primary space-y-1.5">
                    <Select
                      label="Compare against"
                      value={compareAlgorithm}
                      onChange={(e) => setCompareAlgorithm(e.target.value as GraphAlgorithmId)}
                      options={[
                        { value: 'dijkstra', label: "Dijkstra's (Omnidirectional, Optimal)" },
                        { value: 'bidirectional_dijkstra', label: 'Bidirectional Dijkstra (Optimal)' },
                        { value: 'bidirectional_astar', label: 'Bidirectional A* (Start ⇄ End, Optimal)' },
                        { value: 'astar', label: 'A* (Heuristic Directed, Optimal)' },
                        { value: 'weighted_astar', label: 'Weighted A* (1.5x, Suboptimal)' },
                        { value: 'bfs', label: 'BFS (Minimum-Hop, Unweighted)' },
                        { value: 'greedy', label: 'Greedy Best-First (Not Optimal)' },
                        { value: 'dfs', label: 'DFS (Reachability Demo, Not Optimal)' },
                      ]}
                    />
                  </div>
                )}
              </div>
            )}
          </div>
        </Card>

        {/* Section 5: Routing Objective */}
        <Card title="5. Routing Objective" description="Physical metric minimized by search">
          {!fullSweepMode && getAlgorithmCapability(effectiveAlgoId).supportsWeights ? (
            <SegmentedControl<RoutingObjective>
              size="sm"
              value={routingObjective}
              onChange={(val) => setRoutingObjective(val)}
              options={[
                { value: 'shortest', label: 'Shortest Distance' },
                { value: 'fastest', label: 'Fastest Route' },
              ]}
            />
          ) : (
            <p className="text-[11px] text-warning bg-warning-bg border border-warning/20 rounded px-2.5 py-2 leading-relaxed">
              {effectiveAlgoId === 'bfs' || effectiveAlgoId === 'bidirectional_bfs'
                ? 'BFS optimizes Fewest Hops (unweighted edges) — not shortest physical meters or travel time.'
                : effectiveAlgoId === 'dfs'
                ? 'DFS explores reachability without edge weight minimization.'
                : fullSweepMode
                ? 'Full Network Sweep traverses every reachable street from Start.'
                : 'Selected algorithm ignores edge weights and is not guaranteed shortest or fastest.'}
            </p>
          )}
        </Card>

        {/* Section 6: Exploration Mode */}
        <Card
          title="6. Exploration Mode"
          description="Control how deeply competing roads are explored"
        >
          <div className="space-y-3">
            <SegmentedControl<ExplorationMode>
              size="sm"
              value={explorationMode}
              onChange={(m) => {
                setExplorationMode(m);
                if (m !== 'full_network' && fullSweepMode) {
                  setFullSweepMode(false);
                }
              }}
              options={[
                { value: 'efficient', label: 'Mode A: Efficient' },
                { value: 'deep', label: 'Mode B: Deep' },
                { value: 'full_network', label: 'Mode C: Full' },
              ]}
            />

            {explorationMode === 'efficient' && (
              <p className="text-[11px] text-fg-muted leading-snug">
                Uses strict mathematical stopping criteria so search halts as soon as optimality holds.
              </p>
            )}

            {explorationMode === 'deep' && (
              <div className="p-2.5 rounded bg-surface-2 border border-line space-y-2">
                <p className="text-[11px] text-fg-muted leading-snug">
                  Explores competing corridors & candidate bridges until proven optimal, then optionally continues extended educational coverage.
                </p>
                <Slider
                  label="Extended exploration after proof"
                  unit="%"
                  min={0}
                  max={50}
                  step={5}
                  value={extendedExplorationPercent}
                  onChange={setExtendedExplorationPercent}
                />
              </div>
            )}

            <div className="p-2.5 rounded bg-surface-2 border border-line space-y-2">
              {explorationMode === 'full_network' && !fullSweepMode && (
                <p className="text-[11px] text-fg-muted leading-snug">
                  Traverses the complete reachable eligible road graph under the active profile while computing &amp; revealing the exact optimal Start→End route.
                </p>
              )}
              <Toggle
                label="Full Network Sweep"
                description="Explore every reachable street from Start (destination optional)"
                checked={fullSweepMode}
                onChange={(checked) => {
                  setFullSweepMode(checked);
                  if (checked) setExplorationMode('full_network');
                }}
              />
              {fullSweepMode && (
                <SegmentedControl<'full_bfs' | 'full_dfs'>
                  size="sm"
                  value={fullSweepVariant}
                  onChange={setFullSweepVariant}
                  options={[
                    { value: 'full_bfs', label: 'BFS Wavefront' },
                    { value: 'full_dfs', label: 'DFS Snake' },
                  ]}
                />
              )}
              {sweepAutoCompactNote && (
                <p className="text-[11px] text-warning bg-warning-bg border border-warning/20 rounded px-2 py-1 leading-snug">
                  {sweepAutoCompactNote}
                </p>
              )}
            </div>
          </div>
        </Card>

        {/* Section 7: Visualization Settings */}
        <Card title="7. Visualization Settings" description="Playback speed, duration, opacity, & alternatives">
          <div className="space-y-3">
            <Select
              label="Animation duration target"
              value={durationPreset}
              onChange={(e) => setDurationPreset(e.target.value as PlaybackDurationPreset)}
              options={[
                { value: 'quick_10s', label: 'Quick (10s target)' },
                { value: 'normal_30s', label: 'Normal (30s target)' },
                { value: 'detailed_60s', label: 'Detailed (60s target)' },
                { value: 'deep_120s', label: 'Deep Inspection (120s target)' },
                { value: 'custom', label: 'Custom duration (seconds)' },
                { value: 'unrestricted', label: 'Auto (8–15s / Unrestricted)' },
              ]}
            />

            {durationPreset === 'custom' && (
              <Slider
                label="Custom target duration"
                unit="s"
                min={3}
                max={180}
                step={1}
                value={customDurationSec}
                onChange={setCustomDurationSec}
              />
            )}

            <div className="space-y-1">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-fg">Speed multiplier</span>
                <button
                  type="button"
                  onClick={() => setIsAutoSpeed(!isAutoSpeed)}
                  className={`text-[11px] px-2 py-0.5 rounded border transition-colors ${
                    isAutoSpeed
                      ? 'bg-primary text-primary-fg border-primary font-medium'
                      : 'bg-surface-2 text-fg-muted border-line hover:text-fg'
                  }`}
                >
                  Auto (8–15s)
                </button>
              </div>
              <div className="grid grid-cols-4 gap-1">
                {([0.25, 0.5, 1, 2, 5, 10, 'instant'] as const).map((sp) => (
                  <button
                    key={String(sp)}
                    type="button"
                    onClick={() => {
                      setSpeedMultiplier(sp);
                      if (sp === 'instant' && graphRun) skipToResult();
                    }}
                    className={`py-1 rounded text-[11px] font-mono border transition-colors ${
                      speedMultiplier === sp
                        ? 'bg-primary text-primary-fg border-primary font-semibold'
                        : 'bg-surface-2 text-fg-muted border-line hover:text-fg'
                    }`}
                  >
                    {sp === 'instant' ? 'Instant' : `${sp}x`}
                  </button>
                ))}
              </div>
            </div>

            {durationPreset === 'unrestricted' && !isAutoSpeed && (
              <Slider
                label="Streets per frame"
                unit="ev/f"
                min={1}
                max={200}
                step={1}
                value={eventsPerFrame}
                onChange={setEventsPerFrame}
              />
            )}

            <Slider
              label="Explored road opacity"
              unit="%"
              min={15}
              max={100}
              step={5}
              value={Math.round(exploredOpacity * 100)}
              onChange={(pct) => setExploredOpacity(pct / 100)}
            />

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-fg block">Event recording level</label>
              <SegmentedControl<RecordingLevel>
                size="sm"
                value={recordingLevel}
                onChange={setRecordingLevel}
                options={[
                  { value: 'full', label: 'Full' },
                  { value: 'compact', label: 'Compact' },
                  { value: 'none', label: 'None' },
                ]}
              />
              {recordingLevel === 'compact' && (
                <p className="text-[10px] text-fg-muted leading-snug">
                  Compact mode records recent settlement bursts instead of full discovery queues.
                </p>
              )}
            </div>

            <div className="space-y-1.5 pt-1 border-t border-line">
              <Select
                label="Alternative routes (Yen's K-shortest)"
                value={String(alternativeCount)}
                onChange={(e) => setAlternativeCount(Number(e.target.value))}
                options={[
                  { value: '1', label: 'Best route only' },
                  { value: '3', label: 'Top 3 routes' },
                  { value: '5', label: 'Top 5 routes' },
                  { value: '10', label: 'Up to 10 routes' },
                ]}
              />
              {alternativeCount > 1 && (
                <Toggle
                  label="Diversity filter"
                  description="Skip near-identical alternatives (>85% shared)"
                  checked={diversityFilter}
                  onChange={setDiversityFilter}
                />
              )}
              <Toggle
                label="Color-blind friendly palette"
                description="High-contrast Okabe-Ito color encoding"
                checked={colorBlindPalette}
                onChange={toggleColorBlindPalette}
              />
            </div>
          </div>
        </Card>

        {/* Section 8: Run Controls */}
        <Card title="8. Run Controls" description="Execute simulation & manage worker job">
          <div className="space-y-2.5">
            <Button
              variant="primary"
              fullWidth
              leadingIcon={
                isBusy || jobLifecycle === 'computing' ? <Spinner size={16} /> : <Play size={16} />
              }
              disabled={
                isBusy ||
                jobLifecycle === 'computing' ||
                status === 'running' ||
                !isCurrentDirectionSupported ||
                !startCoord ||
                (!isFullSweepOrFullNetwork && !endCoord)
              }
              onClick={handleRunRoadGraphSearch}
            >
              {isBusy
                ? loadStageDetail || 'Loading road network…'
                : jobLifecycle === 'computing'
                ? 'Computing in worker…'
                : status === 'running'
                ? 'Exploring streets…'
                : fullSweepMode
                ? 'Run Full Network Sweep (R)'
                : 'Run road exploration (R)'}
            </Button>

            {runDisabledReason && (
              <p className="text-[11px] text-fg-muted leading-snug text-center break-words">
                {runDisabledReason}
              </p>
            )}

            {status === 'running' && graphRun && (
              <Button
                variant="secondary"
                fullWidth
                leadingIcon={<FastForward size={14} />}
                onClick={skipToResult}
              >
                Skip to Result
              </Button>
            )}

            {!isFullSweepOrFullNetwork && bounds && startNodeId !== null && endNodeId !== null && (
              <Button
                variant="secondary"
                fullWidth
                leadingIcon={<Columns2 size={14} />}
                disabled={isBusy || jobLifecycle === 'computing' || status === 'running'}
                onClick={() => void compareOnCurrentBox()}
              >
                Compare algorithms on this box
              </Button>
            )}

            {jobLifecycle === 'computing' && (
              <Button variant="ghost" fullWidth onClick={cancelComputation}>
                Cancel computation
              </Button>
            )}
          </div>
        </Card>

        {/* Section 9: Live Statistics */}
        <Card title="9. Live Statistics" description="Execution events, unique roads, & separated timings">
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="p-2 rounded-md border border-line bg-surface-2 flex flex-col">
                <span className="text-[11px] text-fg-subtle">Unique explored edges</span>
                <span className="text-base font-mono font-semibold tabular-nums text-fg mt-0.5">
                  {graphRun
                    ? (status === 'completed'
                        ? graphRun.exploredEdgeCount.toLocaleString()
                        : Math.min(playbackIndex, graphRun.exploredEdgeCount).toLocaleString())
                    : 0}
                </span>
                <span className="text-[10px] text-fg-muted font-mono">
                  Events: {graphRun ? `${Math.min(playbackIndex, graphRun.edgeIds.length).toLocaleString()}/${graphRun.edgeIds.length.toLocaleString()}` : '0/0'}
                </span>
              </div>

              <div className="p-2 rounded-md border border-line bg-surface-2 flex flex-col">
                <span className="text-[11px] text-fg-subtle">Intersections visited</span>
                <span className="text-base font-mono font-semibold tabular-nums text-fg mt-0.5">
                  {graphRun ? graphRun.visitedNodeCount.toLocaleString() : 0}
                </span>
                <span className="text-[10px] text-fg-muted font-mono">
                  Reachable: {graphRun?.reachableNodeCount?.toLocaleString() ?? roadGraph?.nodeCount.toLocaleString() ?? 0} nodes
                </span>
              </div>

              <div className="p-2 rounded-md border border-line bg-surface-2 flex flex-col">
                <span className="text-[11px] text-fg-subtle">Network coverage</span>
                <span className="text-base font-mono font-semibold tabular-nums text-fg mt-0.5">
                  {graphRun?.networkCoveragePercent !== undefined
                    ? `${graphRun.networkCoveragePercent}%`
                    : '—'}
                </span>
                <span className="text-[10px] text-fg-muted font-mono">
                  Graph: {roadGraph ? `${roadGraph.nodeCount.toLocaleString()}n / ${roadGraph.edgeCount.toLocaleString()}e` : '0n'}
                </span>
              </div>

              <div className="p-2 rounded-md border border-line bg-surface-2 flex flex-col">
                <span className="text-[11px] text-fg-subtle">Playback / FPS</span>
                <span className="text-base font-mono font-semibold tabular-nums text-fg mt-0.5">
                  {(elapsedTimeMs / 1000).toFixed(2)}s
                </span>
                <span className="text-[10px] text-fg-muted font-mono">
                  FPS: {liveFps > 0 ? liveFps : '—'}
                </span>
              </div>
            </div>

            {/* Separated Timing Breakdown */}
            <div className="p-2 rounded-md bg-surface-2 border border-line text-[11px] font-mono space-y-1">
              <div className="flex items-center justify-between text-fg-muted">
                <span>Network fetch / Build:</span>
                <span className="text-fg">
                  {networkFetchMs.toFixed(0)} ms / {graphBuildMs.toFixed(0)} ms
                </span>
              </div>
              <div className="flex items-center justify-between text-fg-muted">
                <span>Algorithm compute:</span>
                <span className="text-fg">
                  {graphRun ? graphRun.runtimeMs.toFixed(2) : '0.00'} ms
                </span>
              </div>
              {(graphRun?.alternativesRuntimeMs ?? 0) > 0 && (
                <div className="flex items-center justify-between text-fg-muted">
                  <span>Alternatives compute:</span>
                  <span className="text-fg">
                    {(graphRun?.alternativesRuntimeMs ?? 0).toFixed(2)} ms
                  </span>
                </div>
              )}
              {explorationFeed && explorationFeed.candidateCount > 0 && (
                <div className="flex items-center justify-between text-fg-muted pt-1 border-t border-line">
                  <span>Candidate updates:</span>
                  <span className="text-fg font-semibold">
                    {explorationFeed.candidateCount}
                    {explorationFeed.currentBestCandidate
                      ? ` (${Math.round(explorationFeed.currentBestCandidate.distanceMeters)}m)`
                      : ''}
                  </span>
                </div>
              )}
            </div>

            {/* Live Directional Exploration Feed */}
            {explorationFeed && (
              <div className="p-2.5 rounded-md bg-surface-2 border border-line space-y-2 text-xs">
                <div className="flex items-center justify-between gap-1.5 text-[11px]">
                  <div className="flex items-center gap-1.5">
                    <span className="font-semibold text-fg">Exploration feed</span>
                    {explorationFeed.activeDirection === 'reverse' && (
                      <Badge variant="warning" className="text-[9px]">
                        Searching from End
                      </Badge>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setPausedFeedIdx(pausedFeedIdx === null ? playbackIndex : null)
                    }
                    className="px-1.5 py-0.5 rounded border border-line bg-surface text-[10px] font-medium text-fg-muted hover:text-fg transition-colors"
                  >
                    {pausedFeedIdx !== null ? 'Resume feed' : 'Pause feed'}
                  </button>
                </div>

                {explorationFeed.activeDirection === 'bidirectional' ? (
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[10px] font-mono text-fg-subtle">
                      <span>→ Fwd {explorationFeed.dirProgress.forwardPct}%</span>
                      <span>Open: {explorationFeed.openFrontierSize}</span>
                      <span>{explorationFeed.dirProgress.reversePct}% Rev ←</span>
                    </div>
                    <div className="grid grid-cols-2 gap-0.5 h-2 rounded-full bg-surface-3 overflow-hidden">
                      <div className="flex justify-start bg-surface-3">
                        <div
                          className="h-full bg-[#f59e0b] transition-all duration-100"
                          style={{ width: `${explorationFeed.dirProgress.forwardPct}%` }}
                        />
                      </div>
                      <div className="flex justify-end bg-surface-3">
                        <div
                          className="h-full bg-[#d946ef] transition-all duration-100"
                          style={{ width: `${explorationFeed.dirProgress.reversePct}%` }}
                        />
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[10px] font-mono text-fg-subtle">
                      <span>{explorationFeed.pctGraph}% of graph</span>
                      <span>Open: {explorationFeed.openFrontierSize}</span>
                    </div>
                    <div className="w-full h-1.5 rounded-full bg-surface-3 overflow-hidden">
                      <div
                        className="h-full bg-primary transition-all duration-100"
                        style={{
                          width: `${Math.min(
                            100,
                            Math.round(
                              (explorationFeed.activeCount / Math.max(1, explorationFeed.totalEvents)) *
                                100
                            )
                          )}%`,
                        }}
                      />
                    </div>
                  </div>
                )}

                {explorationFeed.metInMiddle && (
                  <div className="px-2 py-1 rounded bg-surface border border-[#22d3ee]/40 text-[11px] font-medium text-fg">
                    Frontiers met — path found in {graphRun?.visitedNodeCount.toLocaleString()} expansions
                  </div>
                )}

                {explorationFeed.headItem && (
                  <div className="text-[11px] text-fg leading-snug break-words">
                    <span className="font-mono font-bold mr-1">
                      {explorationFeed.headItem.isReverse ? '←' : '→'}
                    </span>
                    <span className="text-fg-muted">Exploring: </span>
                    <span className="font-medium capitalize">{explorationFeed.headItem.highway}</span>{' '}
                    <span className="font-semibold">({explorationFeed.headItem.name})</span>
                  </div>
                )}

                <ul className="space-y-1 max-h-32 overflow-y-auto pt-1 border-t border-line">
                  {explorationFeed.recentItems.map((item) => (
                    <li
                      key={`${item.eventIdx}-${item.edgeId}`}
                      className="flex items-center justify-between text-[10px] text-fg-muted gap-1"
                    >
                      <span className="break-words">
                        <span
                          className={`font-mono font-bold mr-1 ${
                            item.isReverse ? 'text-[#d946ef]' : 'text-[#f59e0b]'
                          }`}
                        >
                          {item.isReverse ? '←' : '→'}
                        </span>
                        {item.name} ({item.highway})
                      </span>
                      <span className="font-mono shrink-0 text-[9px] text-fg-subtle">
                        g={Math.round(item.gCost)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Graph Inspector */}
            {roadGraph && (inspectedNode || inspectedEdge) && (
              <div className="p-2 rounded bg-surface-2 border border-line space-y-1 text-[11px]">
                {inspectedNode && (
                  <div>
                    <div className="font-semibold text-fg">
                      Node #{inspectedNode.nodeId} (OSM{' '}
                      {inspectedNode.osmNodeId > 0 ? inspectedNode.osmNodeId : 'synthetic'})
                    </div>
                    <div className="text-fg-muted font-mono">
                      Comp {inspectedNode.componentId} ({inspectedNode.componentSize}n) · Deg{' '}
                      {inspectedNode.inDegree}↗/{inspectedNode.outDegree}↘
                    </div>
                  </div>
                )}
                {inspectedEdge && (
                  <div>
                    <div className="font-semibold text-fg break-words">
                      {inspectedEdge.name || `Way #${inspectedEdge.wayId}`} ({inspectedEdge.highwayType})
                    </div>
                    <div className="text-fg-muted font-mono">
                      {Math.round(inspectedEdge.lengthMeters)}m · {inspectedEdge.speedKmh} km/h
                      {inspectedEdge.oneway ? ' · One-way' : ''}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </Card>

        {/* Section 10: Results and Alternatives */}
        <Card
          title="10. Results and Alternatives"
          description="Structured final outcome, optimality proof, & alternative comparison"
        >
          {!graphRun ? (
            <p className="text-[11px] text-fg-subtle">
              Run a search to inspect detailed optimality proof, alternatives, and exportable metrics.
            </p>
          ) : (
            <div className="space-y-3 text-xs">
              <div className="flex items-center justify-between p-2 rounded-md bg-surface-2 border border-line">
                <span className="font-medium text-fg">Status</span>
                {graphRun.found ? (
                  <Badge variant="success">
                    {graphRun.pathEdges.length === 0 ? 'Sweep complete' : 'Path found'}
                  </Badge>
                ) : (
                  <Badge variant="danger">No path found</Badge>
                )}
              </div>

              {/* Metrics Summary Table */}
              <div className="p-2.5 rounded-md bg-surface-2 border border-line space-y-1.5 text-[11px]">
                <div className="flex justify-between gap-2">
                  <span className="text-fg-muted">Algorithm / Mode:</span>
                  <span className="font-mono font-medium text-fg text-right">
                    {effectiveAlgoId} · {explorationMode} ({effectiveDirection})
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-fg-muted">Objective / Profile:</span>
                  <span className="font-mono text-fg text-right">
                    {routingObjective.replace(/_/g, ' ')} · {travelProfile}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-fg-muted">Route Distance:</span>
                  <span className="font-mono font-semibold text-fg">
                    {graphRun.distanceMeters > 0
                      ? `${Math.round(graphRun.distanceMeters)} m (${(
                          graphRun.distanceMeters / 1000
                        ).toFixed(2)} km)`
                      : '—'}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-fg-muted">Est. Travel Time:</span>
                  <span className="font-mono text-fg">
                    {graphRun.travelTimeSeconds > 0
                      ? formatDurationSec(graphRun.travelTimeSeconds)
                      : '—'}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-fg-muted">Segments / Nodes / Edges:</span>
                  <span className="font-mono text-fg">
                    {graphRun.pathEdges.length} seg · {graphRun.visitedNodeCount.toLocaleString()}n ·{' '}
                    {graphRun.exploredEdgeCount.toLocaleString()}e
                  </span>
                </div>
              </div>

              {/* Optimality Guarantee Plain-English Box */}
              <div className="p-2.5 rounded-md bg-success-bg/40 border border-success/25 text-[11px] text-fg space-y-1">
                <div className="font-semibold flex items-center gap-1.5 text-fg">
                  <CheckCircle2 size={13} className="text-success shrink-0" />
                  <span>Optimality & Guarantee Analysis</span>
                </div>
                <p className="leading-relaxed text-fg-muted break-words whitespace-normal">
                  {buildOptimalityExplanation(
                    effectiveAlgoId,
                    routingObjective,
                    explorationMode,
                    graphRun
                  )}
                </p>
              </div>

              {!graphRun.found && noPathFoundReason && (
                <div className="p-2.5 rounded-md border border-danger/20 bg-danger/10 text-xs text-danger space-y-1">
                  <div className="font-semibold flex items-center gap-1">
                    <AlertCircle size={13} />
                    <span>No path found</span>
                  </div>
                  <p className="text-[11px] leading-relaxed text-fg-muted">{noPathFoundReason}</p>
                </div>
              )}

              {/* Display Layer Quick Toggles */}
              <div className="space-y-1.5 p-2 rounded bg-surface-2 border border-line">
                <Toggle
                  label="Show final route"
                  checked={showFinalPath}
                  onChange={setShowFinalPath}
                />
                <Toggle
                  label="Show explored network"
                  checked={showExploredRoads}
                  onChange={setShowExploredRoads}
                />
                {graphRun.alternativePaths && graphRun.alternativePaths.length > 1 && (
                  <Toggle
                    label="Show alternative routes"
                    checked={showAlternativeRoutes}
                    onChange={setShowAlternativeRoutes}
                  />
                )}
              </div>

              {/* Alternative Routes Selector & Comparator */}
              {graphRun.alternativePaths && graphRun.alternativePaths.length > 1 && (
                <div className="space-y-2 p-2.5 rounded-md bg-surface-2 border border-line">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-fg text-xs">
                      Alternative Routes ({graphRun.alternativePaths.length})
                    </span>
                    <button
                      type="button"
                      onClick={() => setIsolateSelectedAlternative(!isolateSelectedAlternative)}
                      className={`px-2 py-0.5 rounded text-[10px] border transition-colors ${
                        isolateSelectedAlternative
                          ? 'bg-primary text-primary-fg border-primary'
                          : 'bg-surface text-fg-muted border-line hover:text-fg'
                      }`}
                    >
                      {isolateSelectedAlternative ? 'Showing isolated' : 'Isolate selected'}
                    </button>
                  </div>
                  <div className="text-[10px] text-fg-muted">
                    Mode:{' '}
                    {graphRun.alternativesMode === 'diversity_filtered'
                      ? 'Diversity-filtered alternatives'
                      : "Exact Yen's K-shortest paths"}
                  </div>
                  <div className="space-y-1 max-h-48 overflow-y-auto">
                    {graphRun.alternativePaths.map((alt, idx) => {
                      const dotColor = ALT_DOT_COLORS[idx % ALT_DOT_COLORS.length];
                      const active = selectedAlternativeIndex === idx;
                      return (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => {
                            setSelectedAlternativeIndex(idx);
                            if (!showAlternativeRoutes) setShowAlternativeRoutes(true);
                          }}
                          className={`w-full text-left p-2 rounded border text-[11px] transition-colors ${
                            active
                              ? 'bg-surface border-primary shadow-xs'
                              : 'bg-surface/60 border-line hover:bg-surface'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 font-medium text-fg">
                            <span className="flex items-center gap-1.5">
                              <span
                                className="w-2.5 h-2.5 rounded-full shrink-0"
                                style={{ backgroundColor: dotColor }}
                              />
                              {idx === 0 ? 'Best Route' : `Alternative ${idx}`}
                            </span>
                            <span className="font-mono">
                              {(alt.distanceMeters / 1000).toFixed(2)} km · {formatDurationSec(alt.travelTimeSeconds)}
                            </span>
                          </div>
                          {idx > 0 && (
                            <div className="text-[10px] font-mono text-fg-muted mt-0.5 pl-4">
                              +{(alt.percentDiff ?? 0).toFixed(1)}% cost · Overlap{' '}
                              {(alt.sharedEdgeOverlapPercent ?? 0).toFixed(0)}%
                            </div>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Turn-by-Turn Instructions */}
              {turnInstructions.length > 0 && (
                <div className="space-y-1.5">
                  <span className="text-xs font-semibold text-fg block">
                    Turn-by-turn ({turnInstructions.length - 1} segments)
                  </span>
                  <ol className="space-y-1 max-h-44 overflow-y-auto pr-1 text-[11px]">
                    {turnInstructions.map((step) => (
                      <li
                        key={`${step.index}-${step.maneuver}-${step.streetName}`}
                        className="p-2 rounded bg-surface-2 border border-line flex items-start justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="font-medium text-fg leading-snug break-words">{step.text}</div>
                          {step.maneuver !== 'arrive' && (
                            <div className="text-[10px] font-mono text-fg-subtle mt-0.5">
                              {Math.round(step.distanceMeters)} m · ~{Math.max(1, Math.round(step.durationSeconds))}s
                            </div>
                          )}
                        </div>
                        <span className="text-[10px] font-mono text-fg-subtle shrink-0">#{step.index}</span>
                      </li>
                    ))}
                  </ol>
                </div>
              )}

              {/* Side-by-Side Comparison Summary */}
              {compareMode && compareRun && (
                <div className="pt-2 border-t border-line space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-fg">
                    <Columns2 size={14} />
                    <span>Side-by-side comparison</span>
                  </div>
                  <div className="border border-line rounded-md overflow-hidden text-xs">
                    <table className="w-full text-left">
                      <thead className="bg-surface-2 border-b border-line text-[11px] text-fg-muted">
                        <tr>
                          <th className="py-1.5 px-2 font-medium">Metric</th>
                          <th className="py-1.5 px-2 font-medium capitalize">{algorithm}</th>
                          <th className="py-1.5 px-2 font-medium capitalize">{compareAlgorithm}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line text-[11px]">
                        <tr>
                          <td className="py-1.5 px-2 text-fg-muted">Status</td>
                          <td className="py-1.5 px-2 font-medium">
                            {primaryCompleted ? (graphRun.found ? 'Path found' : 'No path') : status}
                          </td>
                          <td className="py-1.5 px-2 font-medium">
                            {compareCompleted ? (compareRun.found ? 'Path found' : 'No path') : status}
                          </td>
                        </tr>
                        <tr>
                          <td className="py-1.5 px-2 text-fg-muted">Edges / Nodes</td>
                          <td className="py-1.5 px-2 font-mono">
                            {comparePrimaryEdges.toLocaleString()} / {comparePrimaryNodes.toLocaleString()}
                          </td>
                          <td className="py-1.5 px-2 font-mono">
                            {compareSecondaryEdges.toLocaleString()} / {compareSecondaryNodes.toLocaleString()}
                          </td>
                        </tr>
                        <tr>
                          <td className="py-1.5 px-2 text-fg-muted">Compute / Sim</td>
                          <td className="py-1.5 px-2 font-mono">
                            {comparePrimaryTime.toFixed(1)}ms / {(elapsedTimeMs / 1000).toFixed(2)}s
                          </td>
                          <td className="py-1.5 px-2 font-mono">
                            {compareSecondaryTime.toFixed(1)}ms / {(compareElapsedTimeMs / 1000).toFixed(2)}s
                          </td>
                        </tr>
                        <tr>
                          <td className="py-1.5 px-2 text-fg-muted">Distance</td>
                          <td className="py-1.5 px-2 font-mono">{Math.round(comparePrimaryDist)}m</td>
                          <td className="py-1.5 px-2 font-mono">{Math.round(compareSecondaryDist)}m</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Post-Run Action Bar */}
              <div className="pt-2 border-t border-line grid grid-cols-2 gap-1.5">
                <Button variant="secondary" className="h-8 text-[11px]" onClick={handleReplay}>
                  Replay
                </Button>
                <Button
                  variant="secondary"
                  className="h-8 text-[11px]"
                  onClick={() => {
                    setShowFinalPath(true);
                    setShowExploredRoads(!showExploredRoads);
                  }}
                >
                  {showExploredRoads ? 'Final Route Only' : 'Show Explored'}
                </Button>
                <Button
                  variant="secondary"
                  className="h-8 text-[11px]"
                  leadingIcon={<Download size={12} />}
                  onClick={handleExportJson}
                >
                  Export JSON
                </Button>
                <Button
                  variant="secondary"
                  className="h-8 text-[11px]"
                  leadingIcon={<Download size={12} />}
                  onClick={handleExportCsv}
                >
                  Export CSV
                </Button>
                <Button
                  variant="ghost"
                  className="col-span-2 h-8 text-[11px]"
                  leadingIcon={<RotateCcw size={12} />}
                  onClick={() => {
                    setStatus('ready');
                    resetSimulation();
                  }}
                >
                  Reset simulation
                </Button>
              </div>
            </div>
          )}
        </Card>
      </div>
    </aside>
  );
}

export default Sidebar;
