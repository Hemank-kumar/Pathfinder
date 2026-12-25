'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { useSimStore } from '@/store/useSimStore';
import { ExplorationDirection, RecordingLevel, TravelProfile } from '@/domain/types';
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
import { GraphAlgorithmId } from '@/lib/algorithms/graphVersions';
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
} from 'lucide-react';

export function Sidebar() {
  const center = useSimStore((s) => s.center);
  const status = useSimStore((s) => s.status);
  const bounds = useSimStore((s) => s.bounds);
  const startCoord = useSimStore((s) => s.startCoord);
  const endCoord = useSimStore((s) => s.endCoord);
  const algorithm = useSimStore((s) => s.algorithm);
  const setAlgorithm = useSimStore((s) => s.setAlgorithm);
  const resetSimulation = useSimStore((s) => s.resetSimulation);

  // Road Network Exploration Mode State
  const roadGraph = useSimStore((s) => s.roadGraph);
  const costMode = useSimStore((s) => s.costMode);
  const setCostMode = useSimStore((s) => s.setCostMode);
  const travelProfile = useSimStore((s) => s.travelProfile);
  const setTravelProfile = useSimStore((s) => s.setTravelProfile);
  const fullSweepMode = useSimStore((s) => s.fullSweepMode);
  const setFullSweepMode = useSimStore((s) => s.setFullSweepMode);
  const fullSweepVariant = useSimStore((s) => s.fullSweepVariant);
  const setFullSweepVariant = useSimStore((s) => s.setFullSweepVariant);
  const sweepAutoCompactNote = useSimStore((s) => s.sweepAutoCompactNote);
  const explorationDirection = useSimStore((s) => s.explorationDirection);
  const setExplorationDirection = useSimStore((s) => s.setExplorationDirection);
  const recordingLevel = useSimStore((s) => s.recordingLevel);
  const setRecordingLevel = useSimStore((s) => s.setRecordingLevel);
  const jobLifecycle = useSimStore((s) => s.jobLifecycle);
  const cancelRoadFetch = useSimStore((s) => s.cancelRoadFetch);
  const cancelComputation = useSimStore((s) => s.cancelComputation);
  const inspectedNode = useSimStore((s) => s.inspectedNode);
  const inspectedEdge = useSimStore((s) => s.inspectedEdge);
  const graphRun = useSimStore((s) => s.graphRun);
  const eventsPerFrame = useSimStore((s) => s.eventsPerFrame);
  const setEventsPerFrame = useSimStore((s) => s.setEventsPerFrame);
  const isAutoSpeed = useSimStore((s) => s.isAutoSpeed);
  const setIsAutoSpeed = useSimStore((s) => s.setIsAutoSpeed);
  const runGraphSearch = useSimStore((s) => s.runGraphSearch);

  // Compare mode
  const compareMode = useSimStore((s) => s.compareMode);
  const setCompareMode = useSimStore((s) => s.setCompareMode);
  const compareAlgorithm = useSimStore((s) => s.compareAlgorithm);
  const setCompareAlgorithm = useSimStore((s) => s.setCompareAlgorithm);
  const compareRun = useSimStore((s) => s.compareRun);
  const playbackIndex = useSimStore((s) => s.playbackIndex);
  const comparePlaybackIndex = useSimStore((s) => s.comparePlaybackIndex);
  const elapsedTimeMs = useSimStore((s) => s.elapsedTimeMs);
  const compareElapsedTimeMs = useSimStore((s) => s.compareElapsedTimeMs);
  const primaryCompleted = useSimStore((s) => s.primaryCompleted);
  const compareCompleted = useSimStore((s) => s.compareCompleted);

  const isDrawingBox = useSimStore((s) => s.isDrawingBox);
  const setIsDrawingBox = useSimStore((s) => s.setIsDrawingBox);
  const fetchRoadsForBounds = useSimStore((s) => s.fetchRoadsForBounds);
  const expandBounds = useSimStore((s) => s.expandBounds);
  const fitBoundsToEndpoints = useSimStore((s) => s.fitBoundsToEndpoints);
  const placementTarget = useSimStore((s) => s.placementTarget);
  const setPlacementTarget = useSimStore((s) => s.setPlacementTarget);

  const errorMessage = useSimStore((s) => s.errorMessage);
  const setErrorMessage = useSimStore((s) => s.setErrorMessage);
  const setToastMessage = useSimStore((s) => s.setToastMessage);
  const streetExplorationOnly = useSimStore((s) => s.streetExplorationOnly);
  const setStreetExplorationOnly = useSimStore((s) => s.setStreetExplorationOnly);
  const loadStage = useSimStore((s) => s.loadStage);
  const loadStageDetail = useSimStore((s) => s.loadStageDetail);
  const retryLastRoadFetch = useSimStore((s) => s.retryLastRoadFetch);
  const snapEndpointsIntoBox = useSimStore((s) => s.snapEndpointsIntoBox);
  const exploreCurrentBox = useSimStore((s) => s.exploreCurrentBox);
  const compareOnCurrentBox = useSimStore((s) => s.compareOnCurrentBox);
  const startNodeId = useSimStore((s) => s.startNodeId);
  const endNodeId = useSimStore((s) => s.endNodeId);

  const finalPath = useSimStore((s) => s.finalPath);
  const showFinalPath = useSimStore((s) => s.showFinalPath);
  const setShowFinalPath = useSimStore((s) => s.setShowFinalPath);
  const noPathFoundReason = useSimStore((s) => s.noPathFoundReason);

  // Step hint text through the flow
  const getStepHint = () => {
    if (isDrawingBox) return 'Drag a rectangle (or click 2 opposite corners)';
    if (!startCoord) return 'Click anywhere on map to place Start (or draw box)';
    if (!fullSweepMode && !endCoord) return 'Click anywhere on map to place Destination';
    if (!bounds) {
      return fullSweepMode
        ? 'Press Run to sweep streets around Start'
        : 'Press Run to auto-load streets for Start & Destination';
    }
    if (status !== 'running' && status !== 'completed') return 'Choose an algorithm and press Run';
    if (status === 'running') {
      return fullSweepMode
        ? 'Sweeping every reachable street...'
        : 'Exploring streets from Start & End...';
    }
    return fullSweepMode
      ? 'Full-network sweep complete.'
      : 'Search complete. Shortest street route visualized.';
  };

  const handleUseCurrentView = async () => {
    setIsDrawingBox(false);
    const bbox = createBBoxFromCenter({ lat: center[0], lng: center[1] }, 1000);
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
    if (!isDrawingBox) {
      setErrorMessage(null);
    }
  };

  // Run Road Graph Search (supports Full Network Sweep or Start -> End routing)
  const handleRunRoadGraphSearch = () => {
    if (!startCoord || (!fullSweepMode && !endCoord)) {
      setErrorMessage(
        fullSweepMode
          ? 'Please click the map to set a Start point for Full Network Sweep.'
          : 'Please click the map to set both Start and Destination points.'
      );
      return;
    }
    setErrorMessage(null);
    runGraphSearch();
  };

  const [pausedFeedIdx, setPausedFeedIdx] = useState<number | null>(null);

  const isBusy = status === 'loading_roads' || status === 'rasterizing';

  const effectiveAlgoId = fullSweepMode ? fullSweepVariant : algorithm;
  const dirSupport = getDirectionSupport(effectiveAlgoId, fullSweepMode);
  const effectiveDirection: ExplorationDirection =
    effectiveAlgoId === 'bidirectional_astar' ||
    effectiveAlgoId === 'bidirectional_dijkstra' ||
    effectiveAlgoId === 'bidirectional_bfs'
      ? 'bidirectional'
      : explorationDirection;
  const isCurrentDirectionSupported = dirSupport[effectiveDirection];

  const hasOutsideEndpoint =
    Boolean(bounds) &&
    ((startCoord !== null && !isCoordInsideBounds(startCoord, bounds)) ||
      (!fullSweepMode && endCoord !== null && !isCoordInsideBounds(endCoord, bounds)));

  const runDisabledReason = (() => {
    if (isBusy) return loadStageDetail || 'Fetching and building road graph…';
    if (jobLifecycle === 'computing') return 'Computing path in Web Worker…';
    if (status === 'running') return 'Simulation playback running…';
    if (!isCurrentDirectionSupported) {
      return dirSupport.reasons[effectiveDirection] || 'Selected exploration direction is unsupported for this algorithm.';
    }
    if (!startCoord) return 'Place a Start point on the map to run.';
    if (!fullSweepMode && !endCoord) return 'Place a Destination point on the map to run.';
    if (bounds && hasOutsideEndpoint) {
      return 'Endpoint(s) sit outside loaded box — snap into box or Run to auto-expand.';
    }
    return null;
  })();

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

    return {
      activeCount,
      totalEvents,
      pctGraph,
      openFrontierSize,
      activeDirection,
      dirProgress,
      metInMiddle,
      headItem: recentItems[0] ?? null,
      recentItems,
    };
  }, [roadGraph, graphRun, playbackIndex, pausedFeedIdx, status]);

  const turnInstructions = useMemo(() => {
    if (!roadGraph || !finalPath || finalPath.kind !== 'road' || !graphRun?.found || finalPath.pathEdges.length === 0) {
      return [];
    }
    return generateTurnByTurnInstructions(roadGraph, finalPath.pathEdges, travelProfile);
  }, [roadGraph, finalPath, graphRun, travelProfile]);

  // Compare mode best value calculation helpers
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
      className="w-80 h-full bg-surface border-l border-line flex flex-col shrink-0 select-none overflow-hidden"
    >
      {/* Sidebar Header & Street Exploration Mode Guardrail */}
      <div className="px-4 py-3 border-b border-line shrink-0 space-y-2 bg-surface">
        <div className="flex items-center justify-between">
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
          <span className="font-medium text-fg truncate" title="Routing on OSM road graph — not a grid.">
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

        {/* Dynamic step hint text */}
        <div className="px-2.5 py-1.5 rounded-md bg-surface-2 border border-line text-xs font-medium text-fg flex items-center gap-2">
          <span className="w-1.5 h-1.5 rounded-full bg-primary shrink-0" />
          <span className="truncate">{getStepHint()}</span>
        </div>
      </div>

      {/* Main Scrollable Panel Content */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {/* Error notification banner with Retry & rate-limit hint */}
        {errorMessage && (
          <div
            role="alert"
            className="p-3 bg-danger-bg border border-danger/30 rounded-md text-xs text-danger space-y-2"
          >
            <div className="flex items-start gap-2">
              <AlertCircle size={15} className="shrink-0 mt-0.5" />
              <div className="flex-1 space-y-1">
                <p className="leading-snug font-medium">{errorMessage}</p>
                <p className="text-[11px] text-fg-muted leading-snug">
                  Public Overpass/Nominatim APIs enforce rate limits — wait a moment or draw a smaller box.
                </p>
              </div>
              <button
                type="button"
                aria-label="Dismiss error"
                onClick={() => setErrorMessage(null)}
                className="text-danger hover:opacity-75 text-xs font-bold"
              >
                ×
              </button>
            </div>
            {(bounds || loadStage === 'error') && (
              <div className="flex items-center gap-2 pt-1">
                <Button
                  variant="secondary"
                  className="h-7 px-2.5 text-[11px]"
                  onClick={() => void retryLastRoadFetch()}
                >
                  Retry road load
                </Button>
              </div>
            )}
          </div>
        )}

        {/* Card 1: Load Road Network */}
        <Card
          title="1. Load road network"
          description={loadStageDetail || 'Fetch vector streets for view or custom box'}
        >
          <div className="space-y-2">
            {(isBusy || loadStage === 'ready') && loadStageDetail && (
              <div className="flex items-center justify-between px-2 py-1 rounded bg-surface-2 border border-line text-[11px]">
                <span className="text-fg-muted">Stage</span>
                <span className="font-mono text-fg font-medium truncate ml-2">{loadStageDetail}</span>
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
              <Button
                variant="ghost"
                fullWidth
                onClick={cancelRoadFetch}
              >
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

        {/* Card 2: Waypoints */}
        <Card title="2. Set waypoints" description="Click or drag markers anywhere (no box limit)">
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

            <div className="flex items-center justify-between p-2 rounded-md bg-surface-2 border border-line">
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-[var(--viz-start)]" />
                <span className="font-medium text-fg">Start point</span>
              </div>
              <span className="font-mono text-[11px] text-fg-subtle">
                {startCoord ? `${startCoord.lat.toFixed(4)}, ${startCoord.lng.toFixed(4)}` : 'Not set'}
              </span>
            </div>

            <div className="flex items-center justify-between p-2 rounded-md bg-surface-2 border border-line">
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-[var(--viz-end)]" />
                <span className="font-medium text-fg">Destination</span>
              </div>
              <span className="font-mono text-[11px] text-fg-subtle">
                {endCoord ? `${endCoord.lat.toFixed(4)}, ${endCoord.lng.toFixed(4)}` : 'Not set'}
              </span>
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

        {/* Card 3: Algorithm & Mode Settings */}
        <Card title="3. Algorithm configuration">
          <div className="space-y-3">
            {/* Part 3: Full Network Sweep Toggle */}
            <div className="p-2.5 rounded-md bg-surface-2 border border-line space-y-2">
              <Toggle
                label="Full Network Sweep"
                description="Explore every reachable street from Start"
                checked={fullSweepMode}
                onChange={setFullSweepMode}
              />

              {fullSweepMode && (
                <div className="pt-1 border-t border-line space-y-1.5">
                  <SegmentedControl<'full_bfs' | 'full_dfs'>
                    size="sm"
                    value={fullSweepVariant}
                    onChange={setFullSweepVariant}
                    options={[
                      { value: 'full_bfs', label: 'BFS Wavefront' },
                      { value: 'full_dfs', label: 'DFS Snake' },
                    ]}
                  />
                  {sweepAutoCompactNote && (
                    <p className="text-[11px] text-warning bg-warning-bg border border-warning/20 rounded px-2 py-1 leading-snug">
                      {sweepAutoCompactNote}
                    </p>
                  )}
                </div>
              )}
            </div>

            {!fullSweepMode && (
              <Select
                label="Search algorithm"
                value={algorithm}
                onChange={(e) => setAlgorithm(e.target.value as AlgorithmId)}
                options={[
                  { value: 'astar', label: 'A* Search (Heuristic Directed, Optimal)' },
                  { value: 'dijkstra', label: "Dijkstra's Algorithm (Uniform Cost, Optimal)" },
                  { value: 'bfs', label: 'Breadth-First Search (Unweighted, Equal-Cost Optimal Only)' },
                  { value: 'weighted_astar', label: 'Weighted A* (Bounded 1.5x, Suboptimal)' },
                  { value: 'greedy', label: 'Greedy Best-First (Not Optimal)' },
                  { value: 'dfs', label: 'Depth-First Search (DFS, Not Optimal)' },
                  { value: 'bidirectional_astar', label: 'Bidirectional A* (Start ⇄ End, Optimal)' },
                  { value: 'bidirectional_dijkstra', label: 'Bidirectional Dijkstra (Start ⇄ End, Optimal)' },
                  { value: 'bidirectional_bfs', label: 'Bidirectional BFS (Equal-Cost Optimal Only)' },
                ]}
              />
            )}

            {/* Exploration Direction (Task 1) */}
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

            {/* Road Network Controls: Travel profile, Cost mode & Compare mode */}
            <div className="space-y-3 pt-1">
                <div>
                  <label className="text-xs font-medium text-fg block mb-1.5">
                    Travel profile
                  </label>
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
                </div>

                {!fullSweepMode && (
                  <div>
                    <label className="text-xs font-medium text-fg block mb-1.5">
                      Optimization target
                    </label>
                    <SegmentedControl
                      value={costMode}
                      onChange={(val) => setCostMode(val as 'shortest' | 'fastest')}
                      options={[
                        { value: 'shortest', label: 'Shortest (Distance)' },
                        { value: 'fastest', label: 'Fastest (Speed limits)' },
                      ]}
                    />
                  </div>
                )}

                {!fullSweepMode && !getAlgorithmCapability(algorithm).supportsWeights && (
                  <p className="text-[11px] text-warning bg-warning-bg border border-warning/20 rounded px-2 py-1.5 leading-snug">
                    {getAlgorithmCapability(algorithm).limitations}
                  </p>
                )}

                {!fullSweepMode && (
                  <div className="pt-1 border-t border-line space-y-2">
                    <Toggle
                      label="Compare mode"
                      description="Synchronized side-by-side maps"
                      checked={compareMode}
                      onChange={setCompareMode}
                    />

                  {!fullSweepMode && compareMode && (
                    <div className="pl-2 pt-1 border-l-2 border-primary space-y-1.5">
                      <Select
                        label="Compare against"
                        value={compareAlgorithm}
                        onChange={(e) =>
                          setCompareAlgorithm(e.target.value as GraphAlgorithmId)
                        }
                        options={[
                          { value: 'bidirectional_dijkstra', label: 'Bidirectional Dijkstra (Optimal)' },
                          { value: 'bidirectional_astar', label: 'Bidirectional A* (Start + End, Optimal)' },
                          { value: 'dijkstra', label: "Dijkstra's (Omnidirectional, Optimal)" },
                          { value: 'astar', label: 'A* (Heuristic Directed, Optimal)' },
                          { value: 'weighted_astar', label: 'Weighted A* (1.5x, Suboptimal)' },
                          { value: 'yens_k_shortest', label: "Yen's K-Shortest (Top 3, Optimal)" },
                          { value: 'lpa_star', label: 'LPA* (Incremental Optimal)' },
                          { value: 'd_star_lite', label: 'D* Lite (Backward Optimal)' },
                          { value: 'greedy', label: 'Greedy Best-First (Not Optimal)' },
                          { value: 'bidirectional_bfs', label: 'Bidirectional BFS (Equal-Cost Only)' },
                          { value: 'bfs', label: 'BFS (Equal-Cost Optimal Only)' },
                          { value: 'dfs', label: 'DFS (Not Optimal)' },
                        ]}
                      />
                    </div>
                  )}
                  </div>
                )}
              </div>
          </div>
        </Card>

        {/* Card 4: Run Exploration & Playback Speed */}
        <Card title="4. Run search" description="Animate exploration on loaded street graph">
          <div className="space-y-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-fg">Exploration speed</span>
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

                {!isAutoSpeed && (
                  <Slider
                    label="Streets per frame"
                    unit="roads/f"
                    min={1}
                    max={150}
                    step={1}
                    value={eventsPerFrame}
                    onChange={setEventsPerFrame}
                  />
                )}

                <div className="pt-1">
                  <label className="text-xs font-medium text-fg block mb-1.5">
                    Event recording
                  </label>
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
                </div>
              </div>

            <Button
              variant="primary"
              fullWidth
              leadingIcon={isBusy || jobLifecycle === 'computing' ? <Spinner size={16} /> : <Play size={16} />}
              disabled={
                isBusy ||
                jobLifecycle === 'computing' ||
                status === 'running' ||
                !isCurrentDirectionSupported ||
                !startCoord ||
                (!fullSweepMode && !endCoord)
              }
              onClick={handleRunRoadGraphSearch}
            >
              {isBusy
                ? loadStageDetail || 'Loading road network…'
                : jobLifecycle === 'computing'
                ? 'Computing in worker…'
                : status === 'running'
                ? 'Simulating…'
                : fullSweepMode
                ? 'Run Full Network Sweep (R)'
                : 'Run road exploration (R)'}
            </Button>

            {runDisabledReason && (
              <p className="text-[11px] text-fg-muted leading-snug text-center">
                {runDisabledReason}
              </p>
            )}

            {!fullSweepMode && bounds && startNodeId !== null && endNodeId !== null && (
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

        {/* Card 5: Statistics Panel */}
        <Card title="5. Statistics" description="Real-time execution metrics">
            <div className="space-y-3">
              {/* Main metrics grid */}
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="p-2.5 rounded-md border border-line bg-surface-2 flex flex-col">
                  <span className="text-fg-subtle">Roads explored</span>
                  <span className="text-lg font-mono font-medium tabular-nums text-fg mt-0.5">
                    {graphRun
                      ? (status === 'completed'
                          ? graphRun.exploredEdgeCount.toLocaleString()
                          : Math.min(playbackIndex, graphRun.exploredEdgeCount).toLocaleString())
                      : 0}
                  </span>
                </div>

                <div className="p-2.5 rounded-md border border-line bg-surface-2 flex flex-col">
                  <span className="text-fg-subtle">Intersections</span>
                  <span className="text-lg font-mono font-medium tabular-nums text-fg mt-0.5">
                    {graphRun ? graphRun.visitedNodeCount.toLocaleString() : 0}
                  </span>
                </div>

                <div className="p-2.5 rounded-md border border-line bg-surface-2 flex flex-col">
                  <span className="text-fg-subtle">Shortest distance</span>
                  <span className="text-lg font-mono font-medium tabular-nums text-fg mt-0.5">
                    {graphRun && graphRun.distanceMeters > 0
                      ? graphRun.distanceMeters >= 1000
                        ? `${(graphRun.distanceMeters / 1000).toFixed(2)} km`
                        : `${Math.round(graphRun.distanceMeters)} m`
                      : '0 m'}
                  </span>
                </div>

                <div className="p-2.5 rounded-md border border-line bg-surface-2 flex flex-col">
                  <span className="text-fg-subtle">Simulation time</span>
                  <span className="text-lg font-mono font-medium tabular-nums text-fg mt-0.5">
                    {(elapsedTimeMs / 1000).toFixed(2)}{' '}
                    <span className="text-xs font-sans text-fg-subtle">s</span>
                  </span>
                  <span className="text-[10px] text-fg-muted font-mono mt-0.5">
                    Compute: {graphRun ? graphRun.runtimeMs.toFixed(1) : '0.0'} ms
                  </span>
                </div>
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
                        setPausedFeedIdx(
                          pausedFeedIdx === null ? playbackIndex : null
                        )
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
                      {/* Split two-half progress bar filling toward the center */}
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
                                (explorationFeed.activeCount /
                                  Math.max(1, explorationFeed.totalEvents)) *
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
                    <div className="text-[11px] text-fg leading-snug">
                      <span className="font-mono font-bold mr-1">
                        {explorationFeed.headItem.isReverse ? '←' : '→'}
                      </span>
                      <span className="text-fg-muted">Exploring: </span>
                      <span className="font-medium capitalize">{explorationFeed.headItem.highway}</span>
                      {' '}
                      <span className="font-semibold">({explorationFeed.headItem.name})</span>
                      {explorationFeed.headItem.gCost > 0 && (
                        <span className="font-mono text-[10px] text-fg-subtle ml-1">
                          g={Math.round(explorationFeed.headItem.gCost)}
                          {explorationFeed.headItem.fCost > 0
                            ? ` f=${Math.round(explorationFeed.headItem.fCost)}`
                            : ''}
                        </span>
                      )}
                    </div>
                  )}

                  <ul className="space-y-1 max-h-36 overflow-y-auto pt-1 border-t border-line">
                    {explorationFeed.recentItems.map((item) => (
                      <li
                        key={`${item.eventIdx}-${item.edgeId}`}
                        className="flex items-center justify-between text-[10px] text-fg-muted gap-1"
                      >
                        <span className="truncate">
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
                          g={Math.round(item.gCost)}, f={Math.round(item.fCost)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {graphRun && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between p-2 rounded-md bg-surface border border-line text-xs">
                    <span className="text-fg-muted">Result</span>
                    {graphRun.found ? (
                      graphRun.pathEdges.length === 0 ? (
                        <Badge variant="success">Sweep complete</Badge>
                      ) : (
                        <Badge variant="success">Path found</Badge>
                      )
                    ) : (
                      <Badge variant="danger">No path found</Badge>
                    )}
                  </div>

                  {graphRun.found && graphRun.pathEdges.length === 0 && (
                    <p className="text-[11px] text-fg-muted bg-surface-2 border border-line rounded p-2 leading-relaxed">
                      Explored every reachable street in this connected street component.
                    </p>
                  )}

                  {graphRun.found && finalPath && (
                    <div className="p-2 rounded-md bg-surface-2 border border-line space-y-2 text-xs">
                      <div className="flex items-center justify-between text-fg-muted">
                        <span>Path segments:</span>
                        <span className="font-mono font-medium text-fg">{graphRun.pathEdges.length}</span>
                      </div>
                      {finalPath.kind === 'road' && finalPath.estimatedTimeSec > 0 && (
                        <div className="flex items-center justify-between text-fg-muted">
                          <span>Est. driving time:</span>
                          <span className="font-mono font-medium text-fg">
                            {Math.round(finalPath.estimatedTimeSec)} s
                          </span>
                        </div>
                      )}
                      <div className="pt-1.5 border-t border-line">
                        <Toggle
                          label="Show final path"
                          description="Toggle route overlay to compare with explored area"
                          checked={showFinalPath}
                          onChange={setShowFinalPath}
                        />
                      </div>
                    </div>
                  )}

                  {!graphRun.found && noPathFoundReason && (
                    <div className="p-2.5 rounded-md border border-danger/20 bg-danger/10 text-xs text-danger space-y-1">
                      <div className="font-semibold flex items-center gap-1">
                        <AlertCircle size={13} />
                        <span>No path found</span>
                      </div>
                      <p className="text-[11px] leading-relaxed text-fg-muted">{noPathFoundReason}</p>
                    </div>
                  )}
                </div>
              )}

              {/* Comparison Results Table (Section 4.6) */}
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
                            {primaryCompleted
                              ? graphRun?.found
                                ? <span className="text-emerald-500 font-semibold">Path found</span>
                                : <span className="text-rose-500 font-semibold">No path</span>
                              : status === 'running'
                              ? <span className="text-primary animate-pulse">Running...</span>
                              : <span className="text-fg-subtle">Ready</span>}
                          </td>
                          <td className="py-1.5 px-2 font-medium">
                            {compareCompleted
                              ? compareRun?.found
                                ? <span className="text-emerald-500 font-semibold">Path found</span>
                                : <span className="text-rose-500 font-semibold">No path</span>
                              : status === 'running'
                              ? <span className="text-primary animate-pulse">Running...</span>
                              : <span className="text-fg-subtle">Ready</span>}
                          </td>
                        </tr>
                        <tr>
                          <td className="py-1.5 px-2 text-fg-muted">Steps / Edges</td>
                          <td
                            className={`py-1.5 px-2 font-mono ${
                              primaryCompleted && comparePrimaryEdges <= compareSecondaryEdges ? 'font-semibold text-primary' : ''
                            }`}
                          >
                            {Math.min(playbackIndex, comparePrimaryEdges).toLocaleString()} / {comparePrimaryEdges.toLocaleString()}
                          </td>
                          <td
                            className={`py-1.5 px-2 font-mono ${
                              compareCompleted && compareSecondaryEdges < comparePrimaryEdges ? 'font-semibold text-primary' : ''
                            }`}
                          >
                            {Math.min(comparePlaybackIndex, compareSecondaryEdges).toLocaleString()} / {compareSecondaryEdges.toLocaleString()}
                          </td>
                        </tr>
                        <tr>
                          <td className="py-1.5 px-2 text-fg-muted">Simulation Time</td>
                          <td
                            className={`py-1.5 px-2 font-mono ${
                              primaryCompleted && elapsedTimeMs <= compareElapsedTimeMs ? 'font-semibold text-primary' : ''
                            }`}
                          >
                            {(elapsedTimeMs / 1000).toFixed(2)}s
                          </td>
                          <td
                            className={`py-1.5 px-2 font-mono ${
                              compareCompleted && compareElapsedTimeMs < elapsedTimeMs ? 'font-semibold text-primary' : ''
                            }`}
                          >
                            {(compareElapsedTimeMs / 1000).toFixed(2)}s
                          </td>
                        </tr>
                        <tr>
                          <td className="py-1.5 px-2 text-fg-muted">Compute Time</td>
                          <td
                            className={`py-1.5 px-2 font-mono ${
                              comparePrimaryTime <= compareSecondaryTime ? 'font-semibold' : ''
                            }`}
                          >
                            {comparePrimaryTime.toFixed(1)}ms
                          </td>
                          <td
                            className={`py-1.5 px-2 font-mono ${
                              compareSecondaryTime < comparePrimaryTime ? 'font-semibold' : ''
                            }`}
                          >
                            {compareSecondaryTime.toFixed(1)}ms
                          </td>
                        </tr>
                        <tr>
                          <td className="py-1.5 px-2 text-fg-muted">Distance</td>
                          <td
                            className={`py-1.5 px-2 font-mono ${
                              comparePrimaryDist <= compareSecondaryDist ? 'font-semibold' : ''
                            }`}
                          >
                            {Math.round(comparePrimaryDist)}m
                          </td>
                          <td
                            className={`py-1.5 px-2 font-mono ${
                              compareSecondaryDist < comparePrimaryDist ? 'font-semibold' : ''
                            }`}
                          >
                            {Math.round(compareSecondaryDist)}m
                          </td>
                        </tr>
                        <tr>
                          <td className="py-1.5 px-2 text-fg-muted">Nodes</td>
                          <td
                            className={`py-1.5 px-2 font-mono ${
                              comparePrimaryNodes <= compareSecondaryNodes ? 'font-semibold' : ''
                            }`}
                          >
                            {comparePrimaryNodes.toLocaleString()}
                          </td>
                          <td
                            className={`py-1.5 px-2 font-mono ${
                              compareSecondaryNodes < comparePrimaryNodes ? 'font-semibold' : ''
                            }`}
                          >
                            {compareSecondaryNodes.toLocaleString()}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
        </Card>

        {/* Turn-by-Turn Directions Panel (when road finalPath has edges) */}
        {turnInstructions.length > 0 && (
          <Card
            title="Turn-by-turn directions"
            description={`${turnInstructions.length - 1} navigation segments`}
          >
            <ol className="space-y-1.5 max-h-56 overflow-y-auto pr-1 text-xs">
              {turnInstructions.map((step) => (
                <li
                  key={`${step.index}-${step.maneuver}-${step.streetName}`}
                  className="p-2 rounded bg-surface-2 border border-line flex items-start justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="font-medium text-fg leading-snug">{step.text}</div>
                    {step.maneuver !== 'arrive' && (
                      <div className="text-[10px] font-mono text-fg-subtle mt-0.5">
                        {step.distanceMeters >= 1000
                          ? `${(step.distanceMeters / 1000).toFixed(2)} km`
                          : `${Math.max(1, Math.round(step.distanceMeters))} m`}
                        {step.durationSeconds > 0
                          ? ` · ~${Math.max(1, Math.round(step.durationSeconds))}s`
                          : ''}
                      </div>
                    )}
                  </div>
                  <span className="text-[10px] font-mono text-fg-subtle shrink-0">
                    #{step.index}
                  </span>
                </li>
              ))}
            </ol>
          </Card>
        )}

        {/* Card 6: Graph & Node Inspector (Road mode) */}
        {roadGraph && (
          <Card
            title="6. Network inspector"
            description={`${roadGraph.nodeCount.toLocaleString()} nodes · ${roadGraph.edgeCount.toLocaleString()} edges · ${roadGraph.componentCount} component${roadGraph.componentCount === 1 ? '' : 's'}`}
          >
            {inspectedNode || inspectedEdge ? (
              <div className="space-y-2 text-[11px]">
                {inspectedNode && (
                  <div className="p-2 rounded bg-surface-2 border border-line space-y-1">
                    <div className="font-semibold text-fg">
                      Node #{inspectedNode.nodeId} (OSM {inspectedNode.osmNodeId > 0 ? inspectedNode.osmNodeId : 'synthetic'})
                    </div>
                    <div className="text-fg-muted font-mono">
                      Component {inspectedNode.componentId} ({inspectedNode.componentSize} nodes) · Deg {inspectedNode.inDegree}↗/{inspectedNode.outDegree}↘
                    </div>
                  </div>
                )}
                {inspectedEdge && (
                  <div className="p-2 rounded bg-surface-2 border border-line space-y-1">
                    <div className="font-semibold text-fg truncate">
                      {inspectedEdge.name || `Way #${inspectedEdge.wayId}`} ({inspectedEdge.highwayType})
                    </div>
                    <div className="text-fg-muted font-mono">
                      {Math.round(inspectedEdge.lengthMeters)}m · {inspectedEdge.speedKmh} km/h
                      {inspectedEdge.oneway ? ' · One-way' : ''}
                      {inspectedEdge.bridge ? ' · Bridge' : ''}
                      {inspectedEdge.tunnel ? ' · Tunnel' : ''}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <p className="text-[11px] text-fg-subtle">
                Click on the road network to inspect intersection and street metadata.
              </p>
            )}
          </Card>
        )}
      </div>
    </aside>
  );
}

export default Sidebar;
