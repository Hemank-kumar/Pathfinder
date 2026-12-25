'use client';

import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import Link from 'next/link';
import {
  Button,
  IconButton,
  Select,
  Slider,
  Toggle,
  SegmentedControl,
  Card,
  Badge,
} from '@/components/ui';
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  RotateCcw,
  Sun,
  Moon,
  ArrowLeft,
  Trash2,
  Sparkles,
  Undo2,
  Redo2,
  Download,
  Upload,
} from 'lucide-react';
import {
  AlgorithmId,
  AlgorithmOptions,
  DiagonalPolicy,
  Point,
  Step,
} from '@/lib/algorithms/types';
import {
  HeuristicComparisonRow,
  MAX_GRID_DIM,
  MIN_GRID_DIM,
  compareGridHeuristics,
  exportGridLabJSON,
  generateRandomObstacles,
  generateRandomizedPrimsMaze,
  generateRecursiveDivisionMaze,
  parseAndValidateGridLabJSON,
  runGridWithWaypoints,
} from '@/domain/grid/gridLab';
import { getCanvasThemeColors } from '@/lib/utils/theme';

interface UndoSnapshot {
  width: number;
  height: number;
  cells: Uint8Array;
  weights: Float32Array;
  start: Point;
  end: Point;
  waypoints: Point[];
}

export default function SandboxPage() {
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [gridWidth, setGridWidth] = useState(40);
  const [gridHeight, setGridHeight] = useState(40);

  const [algorithm, setAlgorithm] = useState<AlgorithmId>('astar');
  const [allowDiagonal, setAllowDiagonal] = useState(true);
  const [diagonalPolicy, setDiagonalPolicy] = useState<DiagonalPolicy>('allow_single_corner');
  const [heuristic, setHeuristic] = useState<'manhattan' | 'euclidean' | 'octile'>('octile');
  const [speed, setSpeed] = useState(35);
  const [editMode, setEditMode] = useState<
    'wall' | 'weight' | 'erase' | 'start' | 'waypoint' | 'end'
  >('wall');
  const [brushWeight, setBrushWeight] = useState(5);
  const [seed, setSeed] = useState(101);
  const [mazeType, setMazeType] = useState<'random' | 'recursive_division' | 'prims'>(
    'recursive_division'
  );

  // Endpoints & ordered waypoints
  const [startPoint, setStartPoint] = useState<Point>({ x: 3, y: 3 });
  const [endPoint, setEndPoint] = useState<Point>({ x: 36, y: 36 });
  const [waypoints, setWaypoints] = useState<Point[]>([]);

  // Grid cells (0 = walkable, 1 = wall) & terrain weights
  const [gridCells, setGridCells] = useState<Uint8Array>(() => new Uint8Array(40 * 40));
  const [gridWeights, setGridWeights] = useState<Float32Array>(() =>
    new Float32Array(40 * 40).fill(1)
  );

  // Undo / Redo stacks
  const [undoStack, setUndoStack] = useState<UndoSnapshot[]>([]);
  const [redoStack, setRedoStack] = useState<UndoSnapshot[]>([]);

  // Import/Export & Heuristic comparison state
  const [showImportBox, setShowImportBox] = useState(false);
  const [importText, setImportText] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [heuristicRows, setHeuristicRows] = useState<HeuristicComparisonRow[] | null>(null);

  // Playback state
  const [steps, setSteps] = useState<Step[]>([]);
  const [finalPath, setFinalPath] = useState<Point[]>([]);
  const [currentStepIndex, setCurrentStepIndex] = useState(0);
  const [status, setStatus] = useState<'idle' | 'running' | 'paused' | 'completed'>('idle');
  const [found, setFound] = useState<boolean | null>(null);
  const [visitedCount, setVisitedCount] = useState(0);
  const [pathLength, setPathLength] = useState(0);
  const [runtimeMs, setRuntimeMs] = useState(0);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const isMouseDownRef = useRef(false);
  const strokeRecordedRef = useRef(false);
  const animFrameIdRef = useRef<number | null>(null);

  useEffect(() => {
    const isDark = document.documentElement.classList.contains('dark');
    const raf = requestAnimationFrame(() => setTheme(isDark ? 'dark' : 'light'));
    return () => cancelAnimationFrame(raf);
  }, []);

  const toggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    if (next === 'dark') {
      document.documentElement.classList.add('dark');
      localStorage.setItem('theme', 'dark');
    } else {
      document.documentElement.classList.remove('dark');
      localStorage.setItem('theme', 'light');
    }
  };

  const resetReplay = useCallback(() => {
    setStatus('idle');
    setSteps([]);
    setFinalPath([]);
    setCurrentStepIndex(0);
    setFound(null);
    setHeuristicRows(null);
  }, []);

  const pushUndoSnapshot = useCallback(() => {
    setUndoStack((prev) => [
      ...prev.slice(-24),
      {
        width: gridWidth,
        height: gridHeight,
        cells: new Uint8Array(gridCells),
        weights: new Float32Array(gridWeights),
        start: { ...startPoint },
        end: { ...endPoint },
        waypoints: waypoints.map((w) => ({ ...w })),
      },
    ]);
    setRedoStack([]);
  }, [gridWidth, gridHeight, gridCells, gridWeights, startPoint, endPoint, waypoints]);

  const handleUndo = () => {
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    setRedoStack((r) => [
      ...r,
      {
        width: gridWidth,
        height: gridHeight,
        cells: new Uint8Array(gridCells),
        weights: new Float32Array(gridWeights),
        start: { ...startPoint },
        end: { ...endPoint },
        waypoints: waypoints.map((w) => ({ ...w })),
      },
    ]);
    setUndoStack((u) => u.slice(0, -1));
    setGridWidth(prev.width);
    setGridHeight(prev.height);
    setGridCells(prev.cells);
    setGridWeights(prev.weights);
    setStartPoint(prev.start);
    setEndPoint(prev.end);
    setWaypoints(prev.waypoints);
    resetReplay();
  };

  const handleRedo = () => {
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    setUndoStack((u) => [
      ...u,
      {
        width: gridWidth,
        height: gridHeight,
        cells: new Uint8Array(gridCells),
        weights: new Float32Array(gridWeights),
        start: { ...startPoint },
        end: { ...endPoint },
        waypoints: waypoints.map((w) => ({ ...w })),
      },
    ]);
    setRedoStack((r) => r.slice(0, -1));
    setGridWidth(next.width);
    setGridHeight(next.height);
    setGridCells(next.cells);
    setGridWeights(next.weights);
    setStartPoint(next.start);
    setEndPoint(next.end);
    setWaypoints(next.waypoints);
    resetReplay();
  };

  const resizeGrid = (newW: number, newH: number) => {
    const w = Math.max(MIN_GRID_DIM, Math.min(MAX_GRID_DIM, Math.floor(newW)));
    const h = Math.max(MIN_GRID_DIM, Math.min(MAX_GRID_DIM, Math.floor(newH)));
    pushUndoSnapshot();
    setGridWidth(w);
    setGridHeight(h);
    setGridCells(new Uint8Array(w * h));
    setGridWeights(new Float32Array(w * h).fill(1));
    setStartPoint({ x: Math.min(2, w - 1), y: Math.min(2, h - 1) });
    setEndPoint({ x: Math.max(0, w - 3), y: Math.max(0, h - 3) });
    setWaypoints([]);
    resetReplay();
  };

  const hasWeightedTerrain = useMemo(() => {
    for (let i = 0; i < gridWeights.length; i++) {
      if (gridWeights[i] > 1.001) return true;
    }
    return false;
  }, [gridWeights]);

  // Draw Grid Canvas
  const drawCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const colors = getCanvasThemeColors();
    const width = canvas.width;
    const height = canvas.height;
    const cellW = width / gridWidth;
    const cellH = height / gridHeight;

    ctx.clearRect(0, 0, width, height);

    // Draw weighted terrain & walls
    for (let y = 0; y < gridHeight; y++) {
      for (let x = 0; x < gridWidth; x++) {
        const idx = y * gridWidth + x;
        if (gridCells[idx] === 1) {
          ctx.fillStyle = colors.wall;
          ctx.fillRect(x * cellW, y * cellH, cellW, cellH);
        } else if (gridWeights[idx] > 1.01) {
          const t = Math.min(1, (gridWeights[idx] - 1) / 8);
          ctx.fillStyle = `rgba(180, 83, 9, ${0.14 + t * 0.34})`;
          ctx.fillRect(x * cellW, y * cellH, cellW, cellH);
          if (cellW >= 12) {
            ctx.fillStyle = colors.frontier;
            ctx.font = '600 9px ui-monospace, monospace';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(
              String(Math.round(gridWeights[idx])),
              (x + 0.5) * cellW,
              (y + 0.5) * cellH
            );
          }
        }
      }
    }

    // Subtle grid lines when cells are wide enough
    if (cellW >= 6 && cellH >= 6) {
      ctx.strokeStyle = colors.road;
      ctx.lineWidth = 0.5;
      ctx.beginPath();
      for (let x = 0; x <= gridWidth; x++) {
        ctx.moveTo(x * cellW, 0);
        ctx.lineTo(x * cellW, height);
      }
      for (let y = 0; y <= gridHeight; y++) {
        ctx.moveTo(0, y * cellH);
        ctx.lineTo(width, y * cellH);
      }
      ctx.stroke();
    }

    // Exploration state map
    const stateMap = new Uint8Array(gridWidth * gridHeight);
    for (let i = 0; i < currentStepIndex && i < steps.length; i++) {
      const s = steps[i];
      if (s.x < 0 || s.x >= gridWidth || s.y < 0 || s.y >= gridHeight) continue;
      const idx = s.y * gridWidth + s.x;
      if (s.type === 'frontier' && stateMap[idx] === 0) stateMap[idx] = 1;
      else if (s.type === 'visit') stateMap[idx] = 2;
      else if (s.type === 'path') stateMap[idx] = 3;
    }

    const paintState = (code: number, fill: string) => {
      ctx.fillStyle = fill;
      for (let y = 0; y < gridHeight; y++) {
        for (let x = 0; x < gridWidth; x++) {
          if (stateMap[y * gridWidth + x] === code) {
            ctx.fillRect(x * cellW, y * cellH, cellW, cellH);
          }
        }
      }
    };

    paintState(1, colors.frontier);
    paintState(2, colors.visited);
    paintState(3, colors.path);

    // Connect path line crisply when completed (handles JPS jump segments cleanly)
    if (
      (status === 'completed' || currentStepIndex >= steps.length) &&
      finalPath.length >= 2
    ) {
      ctx.strokeStyle = colors.path;
      ctx.lineWidth = Math.max(2, Math.min(cellW, cellH) * 0.35);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo((finalPath[0].x + 0.5) * cellW, (finalPath[0].y + 0.5) * cellH);
      for (let i = 1; i < finalPath.length; i++) {
        ctx.lineTo((finalPath[i].x + 0.5) * cellW, (finalPath[i].y + 0.5) * cellH);
      }
      ctx.stroke();
    }

    const drawMarker = (pt: Point, color: string, label: string) => {
      const cx = (pt.x + 0.5) * cellW;
      const cy = (pt.y + 0.5) * cellH;
      const radius = Math.max(4, Math.min(cellW, cellH) * 0.44);
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
      if (cellW >= 12) {
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 9px ui-sans-serif, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, cx, cy);
      }
    };

    waypoints.forEach((wp, i) => drawMarker(wp, '#6366f1', String(i + 1)));
    drawMarker(startPoint, colors.start, 'S');
    drawMarker(endPoint, colors.end, 'E');
  }, [
    gridWidth,
    gridHeight,
    gridCells,
    gridWeights,
    currentStepIndex,
    steps,
    finalPath,
    status,
    startPoint,
    endPoint,
    waypoints,
  ]);

  useEffect(() => {
    if (status !== 'running') {
      if (animFrameIdRef.current) cancelAnimationFrame(animFrameIdRef.current);
      return;
    }

    const animate = () => {
      setCurrentStepIndex((prev) => {
        const next = Math.min(steps.length, prev + speed);
        if (next >= steps.length) {
          setStatus('completed');
          return steps.length;
        }
        return next;
      });
      animFrameIdRef.current = requestAnimationFrame(animate);
    };

    animFrameIdRef.current = requestAnimationFrame(animate);
    return () => {
      if (animFrameIdRef.current) cancelAnimationFrame(animFrameIdRef.current);
    };
  }, [status, steps.length, speed]);

  useEffect(() => {
    drawCanvas();
  }, [drawCanvas, theme]);

  const handleCanvasInteraction = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = Math.floor(((clientX - rect.left) * gridWidth) / rect.width);
    const y = Math.floor(((clientY - rect.top) * gridHeight) / rect.height);
    if (x < 0 || x >= gridWidth || y < 0 || y >= gridHeight) return;

    if (!strokeRecordedRef.current) {
      pushUndoSnapshot();
      strokeRecordedRef.current = true;
    }

    if (editMode === 'start') {
      setStartPoint({ x, y });
      const next = new Uint8Array(gridCells);
      next[y * gridWidth + x] = 0;
      setGridCells(next);
      resetReplay();
      return;
    }

    if (editMode === 'end') {
      setEndPoint({ x, y });
      const next = new Uint8Array(gridCells);
      next[y * gridWidth + x] = 0;
      setGridCells(next);
      resetReplay();
      return;
    }

    if (editMode === 'waypoint') {
      const exists = waypoints.some((w) => w.x === x && w.y === y);
      if (!exists && !(x === startPoint.x && y === startPoint.y) && !(x === endPoint.x && y === endPoint.y)) {
        const next = new Uint8Array(gridCells);
        next[y * gridWidth + x] = 0;
        setGridCells(next);
        setWaypoints((prev) => [...prev.slice(-13), { x, y }]);
        resetReplay();
      }
      return;
    }

    const idx = y * gridWidth + x;
    if (editMode === 'wall') {
      if (
        (x === startPoint.x && y === startPoint.y) ||
        (x === endPoint.x && y === endPoint.y)
      ) {
        return;
      }
      if (gridCells[idx] !== 1) {
        const next = new Uint8Array(gridCells);
        next[idx] = 1;
        setGridCells(next);
        resetReplay();
      }
    } else if (editMode === 'weight') {
      const nextCells = new Uint8Array(gridCells);
      nextCells[idx] = 0;
      const nextWeights = new Float32Array(gridWeights);
      nextWeights[idx] = brushWeight;
      setGridCells(nextCells);
      setGridWeights(nextWeights);
      resetReplay();
    } else if (editMode === 'erase') {
      let changed = false;
      if (gridCells[idx] !== 0) {
        const next = new Uint8Array(gridCells);
        next[idx] = 0;
        setGridCells(next);
        changed = true;
      }
      if (gridWeights[idx] !== 1) {
        const nextW = new Float32Array(gridWeights);
        nextW[idx] = 1;
        setGridWeights(nextW);
        changed = true;
      }
      if (changed) resetReplay();
    }
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    isMouseDownRef.current = true;
    strokeRecordedRef.current = false;
    handleCanvasInteraction(e.clientX, e.clientY);
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!isMouseDownRef.current) return;
    if (editMode === 'wall' || editMode === 'erase' || editMode === 'weight') {
      handleCanvasInteraction(e.clientX, e.clientY);
    }
  };

  const handleMouseUp = () => {
    isMouseDownRef.current = false;
    strokeRecordedRef.current = false;
  };

  const handleRun = () => {
    setErrorMsg(null);
    const effectiveDiagonal = algorithm === 'jps' ? true : allowDiagonal;
    if (algorithm === 'jps' && !allowDiagonal) {
      setAllowDiagonal(true);
    }

    const opts: AlgorithmOptions = {
      allowDiagonal: effectiveDiagonal,
      diagonalPolicy,
      heuristic,
    };

    try {
      const result = runGridWithWaypoints(
        algorithm,
        {
          width: gridWidth,
          height: gridHeight,
          cells: gridCells,
          weights: hasWeightedTerrain ? gridWeights : undefined,
        },
        startPoint,
        waypoints,
        endPoint,
        opts
      );

      setSteps(result.steps);
      setFinalPath(result.path);
      setCurrentStepIndex(0);
      setFound(result.found);
      setVisitedCount(result.visitedCount);
      setPathLength(result.pathLength);
      setRuntimeMs(result.runtimeMs);
      setStatus(result.steps.length > 0 ? 'running' : 'completed');
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Algorithm execution failed.');
    }
  };

  const clearGrid = () => {
    pushUndoSnapshot();
    setGridCells(new Uint8Array(gridWidth * gridHeight));
    setGridWeights(new Float32Array(gridWidth * gridHeight).fill(1));
    setWaypoints([]);
    resetReplay();
  };

  const handleGenerateMaze = () => {
    pushUndoSnapshot();
    const protectedPts = [startPoint, ...waypoints, endPoint];
    const nextSeed = seed;
    const nextCells =
      mazeType === 'recursive_division'
        ? generateRecursiveDivisionMaze(gridWidth, gridHeight, nextSeed, protectedPts)
        : mazeType === 'prims'
        ? generateRandomizedPrimsMaze(gridWidth, gridHeight, nextSeed, protectedPts)
        : generateRandomObstacles(gridWidth, gridHeight, nextSeed, 0.28, protectedPts);

    setGridCells(nextCells);
    setSeed((s) => s + 1);
    resetReplay();
  };

  const handleCompareHeuristics = () => {
    try {
      const rows = compareGridHeuristics(
        {
          width: gridWidth,
          height: gridHeight,
          cells: gridCells,
          weights: hasWeightedTerrain ? gridWeights : undefined,
        },
        startPoint,
        endPoint,
        algorithm
      );
      setHeuristicRows(rows);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Heuristic comparison failed');
    }
  };

  const handleExport = () => {
    const json = exportGridLabJSON({
      width: gridWidth,
      height: gridHeight,
      cells: gridCells,
      weights: gridWeights,
      start: startPoint,
      end: endPoint,
      waypoints,
      allowDiagonal,
      diagonalPolicy,
      heuristic,
    });
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `pathfinder-grid-${gridWidth}x${gridHeight}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportSubmit = () => {
    const parsed = parseAndValidateGridLabJSON(importText);
    if (!parsed.ok) {
      setErrorMsg(parsed.error);
      return;
    }
    pushUndoSnapshot();
    const st = parsed.state;
    setGridWidth(st.width);
    setGridHeight(st.height);
    setGridCells(st.cells);
    setGridWeights(st.weights);
    setStartPoint(st.start);
    setEndPoint(st.end);
    setWaypoints(st.waypoints);
    setAllowDiagonal(st.allowDiagonal);
    setDiagonalPolicy(st.diagonalPolicy);
    setHeuristic(st.heuristic);
    setShowImportBox(false);
    setImportText('');
    setErrorMsg(null);
    resetReplay();
  };

  return (
    <div className="flex flex-col h-screen w-screen overflow-hidden bg-bg text-fg">
      {/* Top Bar */}
      <header className="h-12 w-full bg-surface border-b border-line px-4 flex items-center justify-between gap-4 shrink-0 select-none z-30">
        <div className="flex items-center gap-3">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-xs text-fg-muted hover:text-fg transition-colors"
          >
            <ArrowLeft size={16} />
            <span className="hidden sm:inline">Simulator</span>
          </Link>
          <span className="text-line-strong">|</span>
          <h1 className="text-base font-semibold text-fg">Grid Laboratory</h1>
          <Badge variant="neutral" className="hidden sm:inline-flex font-mono text-[10px]">
            {gridWidth}×{gridHeight} {hasWeightedTerrain ? '· Weighted Terrain' : '· Uniform'}
          </Badge>
        </div>

        <div className="flex items-center gap-1.5">
          <Link
            href="/learn"
            className="text-xs px-2.5 py-1 rounded border border-line bg-surface-2 hover:text-primary transition-colors hidden sm:block"
          >
            Learn Mode
          </Link>
          <IconButton
            aria-label="Undo edit"
            tooltip="Undo"
            icon={<Undo2 size={16} />}
            disabled={undoStack.length === 0}
            onClick={handleUndo}
          />
          <IconButton
            aria-label="Redo edit"
            tooltip="Redo"
            icon={<Redo2 size={16} />}
            disabled={redoStack.length === 0}
            onClick={handleRedo}
          />
          <IconButton
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            tooltip="Toggle theme"
            icon={theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
            onClick={toggleTheme}
          />
        </div>
      </header>

      {/* Main Content */}
      <div className="relative flex-1 flex overflow-hidden">
        <main className="relative flex-1 h-full w-full bg-bg flex flex-col items-center justify-center p-4 overflow-auto gap-3">
          {errorMsg && (
            <div className="max-w-xl w-full px-3 py-2 rounded border border-danger/30 bg-danger-bg text-danger text-xs flex items-center justify-between">
              <span>{errorMsg}</span>
              <button
                type="button"
                onClick={() => setErrorMsg(null)}
                className="font-bold ml-3"
              >
                ×
              </button>
            </div>
          )}

          <div className="relative border border-line rounded-md bg-surface shadow-sm overflow-hidden">
            <canvas
              ref={canvasRef}
              width={600}
              height={600}
              onMouseDown={handleMouseDown}
              onMouseMove={handleMouseMove}
              onMouseUp={handleMouseUp}
              onMouseLeave={handleMouseUp}
              className="cursor-crosshair block select-none"
              style={{ width: '580px', height: '580px', maxWidth: '82vw', maxHeight: '76vh' }}
            />
          </div>

          {heuristicRows && (
            <div className="max-w-xl w-full bg-surface border border-line rounded-md p-3 text-xs">
              <div className="font-semibold text-fg mb-1.5">
                Heuristic & Movement Rule Comparison (on current grid)
              </div>
              <table className="w-full text-left border-collapse font-mono text-[11px]">
                <thead>
                  <tr className="border-b border-line text-fg-subtle font-sans">
                    <th className="py-1 pr-2">Rule</th>
                    <th className="py-1 pr-2">Heuristic</th>
                    <th className="py-1 pr-2">Visited</th>
                    <th className="py-1 pr-2">Cost</th>
                    <th className="py-1">Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {heuristicRows.map((row) => (
                    <tr key={`${row.allowDiagonal}-${row.heuristic}`}>
                      <td className="py-1 pr-2">{row.allowDiagonal ? '8-dir' : '4-dir'}</td>
                      <td className="py-1 pr-2 capitalize">{row.heuristic}</td>
                      <td className="py-1 pr-2">{row.visitedCount.toLocaleString()}</td>
                      <td className="py-1 pr-2">
                        {row.found ? row.pathLength.toFixed(2) : 'Blocked'}
                      </td>
                      <td className="py-1">{row.runtimeMs.toFixed(2)} ms</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </main>

        {/* Sidebar */}
        <aside className="w-80 h-full bg-surface border-l border-line flex flex-col shrink-0 select-none overflow-y-auto p-4 space-y-4">
          <Card title="1. Grid Dimensions & Tools" description="Walls, weighted terrain, waypoints">
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div>
                  <label className="text-[11px] text-fg-subtle block mb-0.5">Width (5–80)</label>
                  <input
                    type="number"
                    min={MIN_GRID_DIM}
                    max={MAX_GRID_DIM}
                    value={gridWidth}
                    onChange={(e) => resizeGrid(Number(e.target.value) || 20, gridHeight)}
                    className="w-full px-2 py-1 rounded border border-line bg-surface-2 font-mono"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-fg-subtle block mb-0.5">Height (5–80)</label>
                  <input
                    type="number"
                    min={MIN_GRID_DIM}
                    max={MAX_GRID_DIM}
                    value={gridHeight}
                    onChange={(e) => resizeGrid(gridWidth, Number(e.target.value) || 20)}
                    className="w-full px-2 py-1 rounded border border-line bg-surface-2 font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-1 text-xs">
                {(['wall', 'weight', 'erase', 'start', 'waypoint', 'end'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setEditMode(m)}
                    className={`px-2 py-1.5 rounded border capitalize transition-colors ${
                      editMode === m
                        ? 'border-primary bg-primary/10 text-primary font-semibold'
                        : 'border-line bg-surface-2 text-fg-muted hover:text-fg'
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>

              {editMode === 'weight' && (
                <Slider
                  label="Terrain weight cost"
                  unit="x"
                  min={2}
                  max={10}
                  step={1}
                  value={brushWeight}
                  onChange={setBrushWeight}
                />
              )}

              {waypoints.length > 0 && (
                <div className="flex items-center justify-between text-[11px] bg-surface-2 border border-line rounded px-2 py-1">
                  <span>{waypoints.length} intermediate waypoint(s)</span>
                  <button
                    type="button"
                    onClick={() => {
                      pushUndoSnapshot();
                      setWaypoints([]);
                      resetReplay();
                    }}
                    className="text-danger hover:underline"
                  >
                    Clear stops
                  </button>
                </div>
              )}

              <Select
                label="Maze generator"
                value={mazeType}
                onChange={(e) =>
                  setMazeType(e.target.value as 'random' | 'recursive_division' | 'prims')
                }
                options={[
                  { value: 'recursive_division', label: 'Recursive Division Maze' },
                  { value: 'prims', label: "Randomized Prim's Maze" },
                  { value: 'random', label: 'Random Obstacles (28%)' },
                ]}
              />

              <div className="grid grid-cols-2 gap-2">
                <Button
                  variant="secondary"
                  leadingIcon={<Sparkles size={14} />}
                  onClick={handleGenerateMaze}
                >
                  Generate (#{seed})
                </Button>
                <Button
                  variant="secondary"
                  leadingIcon={<Trash2 size={14} />}
                  onClick={clearGrid}
                >
                  Reset grid
                </Button>
              </div>
            </div>
          </Card>

          <Card title="2. Algorithm & Movement">
            <div className="space-y-3">
              <Select
                id="sandbox-algo"
                label="Pathfinding algorithm"
                value={algorithm}
                onChange={(e) => {
                  setAlgorithm(e.target.value as AlgorithmId);
                  resetReplay();
                }}
                options={[
                  { value: 'astar', label: 'A* Search (Shortest-Path Optimal)' },
                  { value: 'bidirectional_astar', label: 'Bidirectional A* (Optimal)' },
                  { value: 'weighted_astar', label: 'Weighted A* (1.5x, Bounded Suboptimal)' },
                  { value: 'jps', label: 'Jump Point Search (8-Dir Unweighted, Optimal)' },
                  { value: 'bidirectional_dijkstra', label: 'Bidirectional Dijkstra (Optimal)' },
                  { value: 'dijkstra', label: "Dijkstra's Algorithm (Optimal)" },
                  { value: 'bidirectional_bfs', label: 'Bidirectional BFS (Equal-Cost Only)' },
                  { value: 'bfs', label: 'Breadth-First Search (Equal-Cost Only)' },
                  { value: 'dfs', label: 'Depth-First Search (DFS — Not Optimal)' },
                  { value: 'greedy', label: 'Greedy Best-First (Not Optimal)' },
                ]}
              />

              {(algorithm === 'bfs' || algorithm === 'bidirectional_bfs') && (
                <p className="text-[11px] text-warning bg-warning-bg border border-warning/20 rounded px-2 py-1 leading-snug">
                  BFS only guarantees the shortest path when all moves cost the same (unweighted 4-directional grid).
                </p>
              )}
              {(algorithm === 'dfs' || algorithm === 'greedy') && (
                <p className="text-[11px] text-warning bg-warning-bg border border-warning/20 rounded px-2 py-1 leading-snug">
                  {algorithm === 'dfs' ? 'DFS' : 'Greedy Best-First'} is not guaranteed to find the shortest path.
                </p>
              )}

              <Toggle
                label="Allow diagonal moves"
                description="8-directional grid expansion (√2 cost)"
                checked={allowDiagonal}
                onChange={(checked) => {
                  setAllowDiagonal(checked);
                  setHeuristic((prev) =>
                    checked
                      ? prev === 'manhattan'
                        ? 'octile'
                        : prev
                      : prev === 'octile'
                        ? 'manhattan'
                        : prev
                  );
                  resetReplay();
                }}
              />

              {allowDiagonal && (
                <div>
                  <label className="text-xs font-medium text-fg block mb-1">
                    Diagonal corner rule
                  </label>
                  <SegmentedControl<DiagonalPolicy>
                    size="sm"
                    value={diagonalPolicy}
                    onChange={(p) => {
                      setDiagonalPolicy(p);
                      resetReplay();
                    }}
                    options={[
                      { value: 'allow_single_corner', label: 'Squeeze' },
                      { value: 'no_corner_cutting', label: 'Strict' },
                    ]}
                  />
                </div>
              )}

              {(algorithm === 'astar' ||
                algorithm === 'bidirectional_astar' ||
                algorithm === 'weighted_astar' ||
                algorithm === 'jps' ||
                algorithm === 'greedy') && (
                <Select
                  label="Heuristic function"
                  value={heuristic}
                  onChange={(e) => {
                    setHeuristic(e.target.value as 'manhattan' | 'euclidean' | 'octile');
                    resetReplay();
                  }}
                  options={[
                    { value: 'octile', label: 'Octile distance (8-dir)' },
                    { value: 'euclidean', label: 'Euclidean distance' },
                    { value: 'manhattan', label: 'Manhattan distance (4-dir)' },
                  ]}
                />
              )}

              <Button variant="ghost" fullWidth onClick={handleCompareHeuristics}>
                Compare heuristics on current grid
              </Button>
            </div>
          </Card>

          <Card title="3. Execute, Import & Export">
            <div className="space-y-3">
              <Slider
                label="Playback speed"
                unit="steps/frame"
                min={1}
                max={200}
                value={speed}
                onChange={setSpeed}
              />

              <Button
                variant="primary"
                fullWidth
                leadingIcon={<Play size={16} />}
                disabled={status === 'running'}
                onClick={handleRun}
              >
                Run Grid Search
              </Button>

              <div className="grid grid-cols-2 gap-2">
                <Button
                  variant="secondary"
                  leadingIcon={<Download size={14} />}
                  onClick={handleExport}
                >
                  Export JSON
                </Button>
                <Button
                  variant="secondary"
                  leadingIcon={<Upload size={14} />}
                  onClick={() => setShowImportBox((v) => !v)}
                >
                  Import JSON
                </Button>
              </div>

              {showImportBox && (
                <div className="space-y-2 pt-1">
                  <textarea
                    rows={4}
                    placeholder="Paste exported Grid Lab JSON here..."
                    value={importText}
                    onChange={(e) => setImportText(e.target.value)}
                    className="w-full p-2 text-[11px] font-mono rounded border border-line bg-surface-2 text-fg"
                  />
                  <Button variant="primary" fullWidth onClick={handleImportSubmit}>
                    Load & Validate Grid JSON
                  </Button>
                </div>
              )}
            </div>
          </Card>

          <Card
            title="4. Execution Statistics"
            action={
              found !== null && (
                <Badge variant={found ? 'success' : 'danger'} dot>
                  {found ? 'Path found' : 'No path'}
                </Badge>
              )
            }
          >
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="p-2.5 rounded-md border border-line bg-surface-2 flex flex-col">
                <span className="text-fg-subtle">Nodes visited</span>
                <span className="text-lg font-mono font-medium tabular-nums text-fg mt-0.5">
                  {visitedCount.toLocaleString()}
                </span>
              </div>
              <div className="p-2.5 rounded-md border border-line bg-surface-2 flex flex-col">
                <span className="text-fg-subtle">Path cost</span>
                <span className="text-lg font-mono font-medium tabular-nums text-fg mt-0.5">
                  {pathLength.toFixed(1)}
                </span>
              </div>
              <div className="p-2.5 rounded-md border border-line bg-surface-2 flex flex-col col-span-2">
                <span className="text-fg-subtle">Compute time</span>
                <span className="text-lg font-mono font-medium tabular-nums text-fg mt-0.5">
                  {runtimeMs.toFixed(2)} ms
                </span>
              </div>
            </div>
          </Card>
        </aside>
      </div>

      {/* Bottom Timeline Bar */}
      <div
        role="region"
        aria-label="Simulation playback bar"
        className="h-12 w-full bg-surface border-t border-line px-4 flex items-center gap-3 shrink-0 select-none z-30"
      >
        <div className="flex items-center gap-1 shrink-0">
          <IconButton
            aria-label={status === 'running' ? 'Pause' : 'Play'}
            tooltip={status === 'running' ? 'Pause' : 'Play'}
            icon={status === 'running' ? <Pause size={18} /> : <Play size={18} />}
            variant="secondary"
            disabled={steps.length === 0}
            onClick={() => setStatus(status === 'running' ? 'paused' : 'running')}
          />
          <IconButton
            aria-label="Step backward"
            tooltip="Step backward"
            icon={<SkipBack size={18} />}
            disabled={currentStepIndex <= 0}
            onClick={() => {
              setStatus('paused');
              setCurrentStepIndex((prev) => Math.max(0, prev - 1));
            }}
          />
          <IconButton
            aria-label="Step forward"
            tooltip="Step forward"
            icon={<SkipForward size={18} />}
            disabled={currentStepIndex >= steps.length}
            onClick={() => {
              setStatus('paused');
              setCurrentStepIndex((prev) => Math.min(steps.length, prev + 1));
            }}
          />
          <IconButton
            aria-label="Reset animation"
            tooltip="Reset"
            icon={<RotateCcw size={18} />}
            onClick={() => {
              setStatus('idle');
              setCurrentStepIndex(0);
            }}
          />
        </div>

        <div className="flex-1 flex items-center gap-3 min-w-0">
          <div className="relative flex-1 flex items-center h-4">
            <div className="absolute w-full h-1 bg-surface-3 rounded-full overflow-hidden">
              <div
                className="h-full bg-primary"
                style={{
                  width: `${steps.length > 0 ? (currentStepIndex / steps.length) * 100 : 0}%`,
                }}
              />
            </div>
            <input
              type="range"
              min={0}
              max={Math.max(1, steps.length)}
              value={currentStepIndex}
              disabled={steps.length === 0}
              onChange={(e) => {
                setStatus('paused');
                setCurrentStepIndex(Number(e.target.value));
              }}
              aria-label="Timeline position"
              className="absolute w-full h-4 opacity-0 cursor-pointer disabled:cursor-not-allowed z-10"
            />
            <div
              className="absolute w-3.5 h-3.5 bg-surface border border-line-strong rounded-full shadow-sm pointer-events-none -translate-x-1/2"
              style={{
                left: `${steps.length > 0 ? (currentStepIndex / steps.length) * 100 : 0}%`,
              }}
            />
          </div>

          <div className="font-mono text-xs tabular-nums text-fg-subtle shrink-0">
            <span>{currentStepIndex.toLocaleString()}</span>
            <span className="mx-1">/</span>
            <span>{steps.length.toLocaleString()}</span>
            <span className="ml-1 text-[11px] font-sans">steps</span>
          </div>
        </div>
      </div>
    </div>
  );
}
