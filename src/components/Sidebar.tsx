'use client';

import React from 'react';
import Link from 'next/link';
import { useSimStore } from '@/store/useSimStore';
import { RecordingLevel, TravelProfile } from '@/domain/types';
import { getAlgorithmCapability } from '@/domain/routing/registry';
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

  const finalPath = useSimStore((s) => s.finalPath);
  const showFinalPath = useSimStore((s) => s.showFinalPath);
  const setShowFinalPath = useSimStore((s) => s.setShowFinalPath);
  const noPathFoundReason = useSimStore((s) => s.noPathFoundReason);

  // Step hint text through the flow
  const getStepHint = () => {
    if (isDrawingBox) return 'Drag a rectangle (or click 2 opposite corners)';
    if (!startCoord) return 'Click anywhere on map to place Start (or draw box)';
    if (!endCoord) return 'Click anywhere on map to place Destination';
    if (!bounds) return 'Press Run to auto-load streets for Start & Destination';
    if (status !== 'running' && status !== 'completed') return 'Choose an algorithm and press Run';
    if (status === 'running') return 'Exploring streets from Start & End...';
    return 'Search complete. Shortest street route visualized.';
  };

  const handleUseCurrentView = async () => {
    setIsDrawingBox(false);
    const bbox = createBBoxFromCenter({ lat: center[0], lng: center[1] }, 1000);
    await fetchRoadsForBounds(bbox, { preserveEndpoints: Boolean(startCoord || endCoord) });
  };

  const handleToggleDrawBox = () => {
    setIsDrawingBox(!isDrawingBox);
    if (!isDrawingBox) {
      setErrorMessage(null);
    }
  };

  // Run Road Graph Search (supports auto-loading corridor when Start & End are placed outside box)
  const handleRunRoadGraphSearch = () => {
    if (!startCoord || !endCoord) {
      setErrorMessage('Please click the map to set both Start and Destination points.');
      return;
    }
    setErrorMessage(null);
    runGraphSearch();
  };

  const isBusy = status === 'loading_roads' || status === 'rasterizing';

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
          <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-fg-muted">
            <Route size={14} className="text-primary" />
            <span>Street Network</span>
          </div>
          {bounds ? (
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
        <Card title="1. Select city area" description="Optional box — or place pins anywhere">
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
              {isDrawingBox ? 'Drag box or click 2 corners' : 'Draw custom rectangle'}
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
              options={[
                { value: 'bidirectional_dijkstra', label: 'Bidirectional Dijkstra (All Streets Start + End)' },
                { value: 'bidirectional_bfs', label: 'Bidirectional BFS (All Streets Unweighted)' },
                { value: 'bidirectional_astar', label: 'Bidirectional A* (Directed Start + End)' },
                { value: 'dijkstra', label: "Dijkstra's Algorithm (Full Flood from Start)" },
                { value: 'astar', label: 'A* Search (Heuristic Directed)' },
                { value: 'weighted_astar', label: 'Weighted A* (Bounded 1.5x)' },
                { value: 'greedy', label: 'Greedy Best-First (Narrow)' },
                { value: 'bfs', label: 'Breadth-First Search (BFS)' },
                { value: 'dfs', label: 'Depth-First Search (DFS - Wandering)' },
              ]}
            />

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

                {!getAlgorithmCapability(algorithm).supportsWeights && (
                  <p className="text-[11px] text-warning bg-warning-bg border border-warning/20 rounded px-2 py-1.5 leading-snug">
                    {getAlgorithmCapability(algorithm).limitations}
                  </p>
                )}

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
                          { value: 'bidirectional_dijkstra', label: 'Bidirectional Dijkstra (All Streets)' },
                          { value: 'bidirectional_astar', label: 'Bidirectional A* (Start + End)' },
                          { value: 'dijkstra', label: "Dijkstra's (Omnidirectional)" },
                          { value: 'astar', label: 'A* (Heuristic Directed)' },
                          { value: 'weighted_astar', label: 'Weighted A* (1.5x)' },
                          { value: 'yens_k_shortest', label: "Yen's K-Shortest (Top 3)" },
                          { value: 'lpa_star', label: 'LPA* (Incremental Optimal)' },
                          { value: 'd_star_lite', label: 'D* Lite (Backward Optimal)' },
                          { value: 'greedy', label: 'Greedy Best-First' },
                          { value: 'bidirectional_bfs', label: 'Bidirectional BFS' },
                          { value: 'bfs', label: 'BFS (Breadth-First)' },
                          { value: 'dfs', label: 'DFS (Depth-First)' },
                        ]}
                      />
                    </div>
                  )}
                </div>
              </div>
          </div>
        </Card>

        {/* Card 4: Playback & Action */}
        <Card title="4. Execution & Speed">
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
              disabled={isBusy || jobLifecycle === 'computing' || status === 'running'}
              onClick={handleRunRoadGraphSearch}
            >
              {isBusy
                ? 'Processing roads...'
                : jobLifecycle === 'computing'
                ? 'Computing in worker...'
                : status === 'running'
                ? 'Simulating...'
                : 'Run road exploration'}
            </Button>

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
        </Card>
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
