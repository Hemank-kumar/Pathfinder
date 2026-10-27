'use client';

import React, { useState } from 'react';
import { useSimStore } from '@/store/useSimStore';
import { AlgorithmId, GridData } from '@/lib/algorithms/types';
import { GraphAlgorithmId } from '@/lib/algorithms/graphVersions';
import { runAlgorithm } from '@/lib/algorithms';
import { createBBoxFromCenter } from '@/lib/data/geo';
import { snapToNearestRoad } from '@/lib/data/snapping';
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
  ChevronDown,
  ChevronUp,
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
  const startPoint = useSimStore((s) => s.startPoint);
  const endPoint = useSimStore((s) => s.endPoint);
  const startNodeId = useSimStore((s) => s.startNodeId);
  const endNodeId = useSimStore((s) => s.endNodeId);
  const setStartCoord = useSimStore((s) => s.setStartCoord);
  const setEndCoord = useSimStore((s) => s.setEndCoord);
  const algorithm = useSimStore((s) => s.algorithm);
  const setAlgorithm = useSimStore((s) => s.setAlgorithm);
  const algorithmOptions = useSimStore((s) => s.algorithmOptions);
  const setAlgorithmOptions = useSimStore((s) => s.setAlgorithmOptions);
  const speed = useSimStore((s) => s.speed);
  const setSpeed = useSimStore((s) => s.setSpeed);
  const resetSimulation = useSimStore((s) => s.resetSimulation);

  // Road Network Exploration Mode State
  const viewMode = useSimStore((s) => s.viewMode);
  const setViewMode = useSimStore((s) => s.setViewMode);
  const roadGraph = useSimStore((s) => s.roadGraph);
  const costMode = useSimStore((s) => s.costMode);
  const setCostMode = useSimStore((s) => s.setCostMode);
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
  const setElapsedTimeMs = useSimStore((s) => s.setElapsedTimeMs);
  const compareElapsedTimeMs = useSimStore((s) => s.compareElapsedTimeMs);
  const primaryCompleted = useSimStore((s) => s.primaryCompleted);
  const compareCompleted = useSimStore((s) => s.compareCompleted);
  const currentStep = useSimStore((s) => s.currentStep);

  const gridData = useSimStore((s) => s.gridData);
  const isDrawingBox = useSimStore((s) => s.isDrawingBox);
  const setIsDrawingBox = useSimStore((s) => s.setIsDrawingBox);
  const fetchRoadsForBounds = useSimStore((s) => s.fetchRoadsForBounds);

  const setStatus = useSimStore((s) => s.setStatus);
  const setCurrentStep = useSimStore((s) => s.setCurrentStep);
  const setTotalSteps = useSimStore((s) => s.setTotalSteps);
  const simulationResult = useSimStore((s) => s.simulationResult);
  const setSimulationResult = useSimStore((s) => s.setSimulationResult);

  const errorMessage = useSimStore((s) => s.errorMessage);
  const setErrorMessage = useSimStore((s) => s.setErrorMessage);
  const setToastMessage = useSimStore((s) => s.setToastMessage);

  const finalPath = useSimStore((s) => s.finalPath);
  const setFinalPath = useSimStore((s) => s.setFinalPath);
  const showFinalPath = useSimStore((s) => s.showFinalPath);
  const setShowFinalPath = useSimStore((s) => s.setShowFinalPath);
  const setFinalPathProgress = useSimStore((s) => s.setFinalPathProgress);
  const noPathFoundReason = useSimStore((s) => s.noPathFoundReason);
  const setNoPathFoundReason = useSimStore((s) => s.setNoPathFoundReason);

  const [optionsOpen, setOptionsOpen] = useState(false);

  // Step hint text through the flow
  const getStepHint = () => {
    if (!bounds) return 'Select an area to explore';
    if (!startCoord) return 'Click the map to set the start';
    if (!endCoord) return 'Click the map to set the destination';
    if (status !== 'running' && status !== 'completed') return 'Choose an algorithm and press Run';
    if (status === 'running') return 'Exploring road network in real-time...';
    return 'Search complete. Shortest route visualized.';
  };

  const handleUseCurrentView = async () => {
    setIsDrawingBox(false);
    const bbox = createBBoxFromCenter({ lat: center[0], lng: center[1] }, 1000);
    await fetchRoadsForBounds(bbox);
  };

  const handleToggleDrawBox = () => {
    setIsDrawingBox(!isDrawingBox);
    if (!isDrawingBox) {
      setErrorMessage(null);
    }
  };

  // Run Road Graph Search
  const handleRunRoadGraphSearch = () => {
    if (!roadGraph) {
      setErrorMessage('Please select an area first.');
      return;
    }
    if (startNodeId === null || endNodeId === null) {
      setErrorMessage('Please click the map to set both start and destination points.');
      return;
    }
    setErrorMessage(null);
    runGraphSearch();
  };

  // Run Raster Grid Search
  const handleRunGridAlgorithm = () => {
    if (!gridData) {
      setErrorMessage('Please select an area first (click "Use view" or "Draw box").');
      return;
    }

    let effectiveStart = startPoint;
    let effectiveEnd = endPoint;

    if (!effectiveStart && startCoord) {
      const snapped = snapToNearestRoad(startCoord, gridData);
      if (snapped) {
        effectiveStart = snapped.point;
        setStartCoord(snapped.coord, snapped.point);
      }
    }

    if (!effectiveEnd && endCoord) {
      const snapped = snapToNearestRoad(endCoord, gridData);
      if (snapped) {
        effectiveEnd = snapped.point;
        setEndCoord(snapped.coord, snapped.point);
      }
    }

    if (!effectiveStart || !effectiveEnd) {
      setErrorMessage('Please click the map to place both a Start and Target point.');
      return;
    }

    setErrorMessage(null);

    const grid: GridData = {
      width: gridData.width,
      height: gridData.height,
      cells: gridData.matrix,
    };

    const result = runAlgorithm(algorithm, grid, effectiveStart, effectiveEnd, algorithmOptions);
    const realDistanceKm = (result.path.length * gridData.cellSizeMeters) / 1000;

    setSimulationResult({
      steps: result.steps,
      path: result.path,
      visitedCount: result.visitedCount,
      pathLength: result.path.length,
      runtimeMs: result.runtimeMs,
      realDistanceKm,
    });

    if (result.found && result.path.length > 0) {
      setFinalPath({
        kind: 'grid',
        points: result.path,
        realDistanceMeters: result.path.length * gridData.cellSizeMeters,
        cellCount: result.path.length,
      });
      setFinalPathProgress(0);
      setNoPathFoundReason(null);
    } else {
      const reason =
        'No path connects these points (start/destination blocked or in disconnected areas).';
      setFinalPath(null);
      setNoPathFoundReason(reason);
      setToastMessage(reason);
      setErrorMessage(reason);
    }

    setTotalSteps(result.steps.length);
    setCurrentStep(0);
    setElapsedTimeMs(0);
    setStatus('running');
  };

  const isBusy = status === 'loading_roads' || status === 'rasterizing';
  const isRoadMode = viewMode === 'road_network';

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
      {/* Sidebar Header & Flow Step Hint */}
      <div className="px-4 py-3 border-b border-line shrink-0 space-y-2 bg-surface">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold uppercase tracking-wider text-fg-muted">
            Mode
          </span>
          {bounds && (
            <Badge variant="neutral" className="text-[10px] font-mono">
              Area ready
            </Badge>
          )}
        </div>

        {/* 1. Mode Segmented Control: Road network | Grid */}
        <SegmentedControl
          value={viewMode}
          onChange={(val) => setViewMode(val as 'grid' | 'road_network')}
          options={[
            {
              value: 'road_network',
              label: 'Road network',
              icon: <Route size={14} />,
            },
            {
              value: 'grid',
              label: 'Grid',
              icon: <Square size={14} />,
            },
          ]}
        />

        {/* Dynamic step hint text */}
        <div className="px-2.5 py-1.5 rounded-md bg-surface-2 border border-line text-xs font-medium text-fg flex items-center gap-2">
          <span className="w-1.5 h-1.5 rounded-full bg-primary shrink-0" />
          <span className="truncate">{getStepHint()}</span>
        </div>
      </div>

      {/* Main Scrollable Panel Content */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {/* Error notification banner */}
        {errorMessage && (
          <div
            role="alert"
            className="p-3 bg-danger-bg border border-danger/30 rounded-md text-xs text-danger flex items-start gap-2.5"
          >
            <AlertCircle size={16} className="shrink-0 mt-0.5" />
            <div className="flex-1">
              <span>{errorMessage}</span>
            </div>
            <button
              type="button"
              onClick={() => setErrorMessage(null)}
              className="text-danger hover:opacity-75 text-xs font-bold"
            >
              ×
            </button>
          </div>
        )}

        {/* Card 1: Area Selection */}
        <Card title="1. Select city area" description="Fetch real OpenStreetMap vector roads">
          <div className="space-y-2">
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
              {isDrawingBox ? 'Click opposite corners' : 'Draw custom rectangle'}
            </Button>
          </div>
        </Card>

        {/* Card 2: Waypoints */}
        <Card title="2. Set waypoints" description="Intersections snap automatically">
          <div className="space-y-2 text-xs">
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
              <Button
                variant="ghost"
                fullWidth
                disabled={status === 'running'}
                onClick={resetSimulation}
              >
                Clear points
              </Button>
            )}
          </div>
        </Card>

        {/* Card 3: Algorithm & Mode Settings */}
        <Card title="3. Algorithm configuration">
          <div className="space-y-3">
            <Select
              label="Search algorithm"
              value={algorithm}
              onChange={(e) => setAlgorithm(e.target.value as AlgorithmId)}
              options={
                isRoadMode
                  ? [
                      { value: 'astar', label: 'A* Search (Direct Wave)' },
                      { value: 'dijkstra', label: "Dijkstra's Algorithm (Uniform Wave)" },
                      { value: 'greedy', label: 'Greedy Best-First (Narrow)' },
                      { value: 'bfs', label: 'Breadth-First Search (BFS)' },
                      { value: 'dfs', label: 'Depth-First Search (DFS - Wandering)' },
                    ]
                  : [
                      { value: 'astar', label: 'A* Search (Optimal & Fast)' },
                      { value: 'dijkstra', label: "Dijkstra's Algorithm (Uniform)" },
                      { value: 'bfs', label: 'Breadth-First Search (BFS)' },
                      { value: 'dfs', label: 'Depth-First Search (DFS - Demo)' },
                      { value: 'greedy', label: 'Greedy Best-First' },
                    ]
              }
            />

            {/* In Road Network mode: Cost mode & Compare mode */}
            {isRoadMode && (
              <div className="space-y-3 pt-1">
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
                        onChange={(e) =>
                          setCompareAlgorithm(e.target.value as GraphAlgorithmId)
                        }
                        options={[
                          { value: 'dijkstra', label: "Dijkstra's (Omnidirectional)" },
                          { value: 'astar', label: 'A* (Heuristic Directed)' },
                          { value: 'greedy', label: 'Greedy Best-First' },
                          { value: 'bfs', label: 'BFS (Breadth-First)' },
                          { value: 'dfs', label: 'DFS (Depth-First)' },
                        ]}
                      />
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* In Grid mode: diagonal toggle and heuristic selection */}
            {!isRoadMode && (
              <div className="border border-line rounded-md overflow-hidden">
                <button
                  type="button"
                  onClick={() => setOptionsOpen(!optionsOpen)}
                  className="w-full px-3 py-2 text-xs text-fg-muted hover:text-fg bg-surface-2 flex items-center justify-between transition-colors"
                >
                  <span>Options</span>
                  {optionsOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                </button>

                {optionsOpen && (
                  <div className="p-3 space-y-3 border-t border-line bg-surface">
                    <Toggle
                      label="Allow diagonal moves"
                      description="8-directional grid expansion"
                      checked={algorithmOptions.allowDiagonal}
                      onChange={(checked) => setAlgorithmOptions({ allowDiagonal: checked })}
                    />

                    {(algorithm === 'astar' || algorithm === 'greedy') && (
                      <Select
                        label="Heuristic"
                        value={algorithmOptions.heuristic ?? 'euclidean'}
                        onChange={(e) =>
                          setAlgorithmOptions({
                            heuristic: e.target.value as 'manhattan' | 'euclidean' | 'octile',
                          })
                        }
                        options={[
                          { value: 'euclidean', label: 'Euclidean distance' },
                          { value: 'manhattan', label: 'Manhattan distance' },
                          { value: 'octile', label: 'Octile distance' },
                        ]}
                      />
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </Card>

        {/* Card 4: Playback & Action */}
        <Card title="4. Execution & Speed">
          <div className="space-y-4">
            {isRoadMode ? (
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
                    label="Events per frame"
                    unit="roads/f"
                    min={1}
                    max={1500}
                    step={10}
                    value={eventsPerFrame}
                    onChange={setEventsPerFrame}
                  />
                )}
              </div>
            ) : (
              <Slider
                label="Speed"
                unit="steps/frame"
                min={1}
                max={1000}
                step={10}
                value={speed}
                onChange={setSpeed}
              />
            )}

            <Button
              variant="primary"
              fullWidth
              leadingIcon={isBusy ? <Spinner size={16} /> : <Play size={16} />}
              disabled={isBusy || status === 'running'}
              onClick={isRoadMode ? handleRunRoadGraphSearch : handleRunGridAlgorithm}
            >
              {isBusy
                ? 'Processing roads...'
                : status === 'running'
                ? 'Simulating...'
                : isRoadMode
                ? 'Run road exploration'
                : 'Run grid algorithm'}
            </Button>
          </div>
        </Card>

        {/* Card 5: Statistics Panel */}
        <Card title="5. Statistics" description="Real-time execution metrics">
          {isRoadMode ? (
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

              {/* Status Badge & Path details */}
              {graphRun && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between p-2 rounded-md bg-surface border border-line text-xs">
                    <span className="text-fg-muted">Result</span>
                    {graphRun.found ? (
                      <Badge variant="success">Path found</Badge>
                    ) : (
                      <Badge variant="danger">No path found</Badge>
                    )}
                  </div>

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
          ) : (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="p-2.5 rounded-md border border-line bg-surface-2 flex flex-col">
                  <span className="text-fg-subtle">Nodes visited</span>
                  <span className="text-lg font-mono font-medium tabular-nums text-fg mt-0.5">
                    {simulationResult
                      ? (status === 'completed'
                          ? simulationResult.visitedCount.toLocaleString()
                          : Math.min(currentStep, simulationResult.visitedCount).toLocaleString())
                      : 0}
                  </span>
                </div>

                <div className="p-2.5 rounded-md border border-line bg-surface-2 flex flex-col">
                  <span className="text-fg-subtle">Path length</span>
                  <span className="text-lg font-mono font-medium tabular-nums text-fg mt-0.5">
                    {simulationResult ? simulationResult.pathLength : 0}{' '}
                    <span className="text-xs font-sans text-fg-subtle">cells</span>
                  </span>
                </div>

                <div className="p-2.5 rounded-md border border-line bg-surface-2 flex flex-col">
                  <span className="text-fg-subtle">Real distance</span>
                  <span className="text-lg font-mono font-medium tabular-nums text-fg mt-0.5">
                    {simulationResult && simulationResult.realDistanceKm > 0
                      ? simulationResult.realDistanceKm >= 1
                        ? `${simulationResult.realDistanceKm.toFixed(2)} km`
                        : `${Math.round(simulationResult.realDistanceKm * 1000)} m`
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
                    Compute: {simulationResult ? simulationResult.runtimeMs.toFixed(1) : '0.0'} ms
                  </span>
                </div>
              </div>

              {simulationResult && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between p-2 rounded-md bg-surface border border-line text-xs">
                    <span className="text-fg-muted">Result</span>
                    {simulationResult.path.length > 0 ? (
                      <Badge variant="success">Path found</Badge>
                    ) : (
                      <Badge variant="danger">No path found</Badge>
                    )}
                  </div>

                  {simulationResult.path.length > 0 && finalPath && (
                    <div className="p-2 rounded-md bg-surface-2 border border-line space-y-2 text-xs">
                      <div className="flex items-center justify-between text-fg-muted">
                        <span>Route cells:</span>
                        <span className="font-mono font-medium text-fg">{simulationResult.pathLength}</span>
                      </div>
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

                  {simulationResult.path.length === 0 && (
                    <div className="p-2.5 rounded-md border border-danger/20 bg-danger/10 text-xs text-danger space-y-1">
                      <div className="font-semibold flex items-center gap-1">
                        <AlertCircle size={13} />
                        <span>No path found</span>
                      </div>
                      <p className="text-[11px] leading-relaxed text-fg-muted">
                        {noPathFoundReason || 'Start or destination is blocked or in disconnected areas.'}
                      </p>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </Card>
      </div>
    </aside>
  );
}

export default Sidebar;
