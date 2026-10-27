'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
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
} from 'lucide-react';
import { AlgorithmId, AlgorithmOptions, Point, Step } from '@/lib/algorithms/types';
import { runAlgorithm } from '@/lib/algorithms';
import { getCanvasThemeColors } from '@/lib/utils/theme';

const GRID_SIZE = 60; // 60x60 grid for smooth, fast interactive canvas editing

export default function SandboxPage() {
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [algorithm, setAlgorithm] = useState<AlgorithmId>('astar');
  const [allowDiagonal, setAllowDiagonal] = useState(true);
  const [heuristic, setHeuristic] = useState<'manhattan' | 'euclidean' | 'octile'>('octile');
  const [speed, setSpeed] = useState(50); // steps per frame
  const [editMode, setEditMode] = useState<'wall' | 'erase' | 'start' | 'end'>('wall');

  // Waypoints
  const [startPoint, setStartPoint] = useState<Point>({ x: 5, y: 5 });
  const [endPoint, setEndPoint] = useState<Point>({ x: 54, y: 54 });

  // Grid cells (0 = walkable, 1 = wall)
  const [gridCells, setGridCells] = useState<Uint8Array>(() => new Uint8Array(GRID_SIZE * GRID_SIZE));

  // Simulation playback state
  const [steps, setSteps] = useState<Step[]>([]);
  const [currentStepIndex, setCurrentStepIndex] = useState(0);
  const [status, setStatus] = useState<'idle' | 'running' | 'paused' | 'completed'>('idle');
  const [found, setFound] = useState<boolean | null>(null);
  const [visitedCount, setVisitedCount] = useState(0);
  const [pathLength, setPathLength] = useState(0);
  const [runtimeMs, setRuntimeMs] = useState(0);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const isMouseDownRef = useRef(false);
  const animFrameIdRef = useRef<number | null>(null);

  // Sync theme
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

  // Re-draw grid on canvas
  const drawCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const colors = getCanvasThemeColors();
    const width = canvas.width;
    const height = canvas.height;
    const cellW = width / GRID_SIZE;
    const cellH = height / GRID_SIZE;

    // Background
    ctx.clearRect(0, 0, width, height);

    // Grid lines (subtle)
    ctx.strokeStyle = colors.road;
    ctx.lineWidth = 0.5;

    // Draw cells (walkable / wall)
    for (let y = 0; y < GRID_SIZE; y++) {
      for (let x = 0; x < GRID_SIZE; x++) {
        const idx = y * GRID_SIZE + x;
        if (gridCells[idx] === 1) {
          ctx.fillStyle = colors.wall;
          ctx.fillRect(x * cellW, y * cellH, cellW, cellH);
        }
      }
    }

    // Draw visited and frontier steps up to currentStepIndex
    const stateMap = new Uint8Array(GRID_SIZE * GRID_SIZE); // 0=none, 1=frontier, 2=visited, 3=path

    for (let i = 0; i < currentStepIndex && i < steps.length; i++) {
      const s = steps[i];
      const idx = s.y * GRID_SIZE + s.x;
      if (s.type === 'frontier' && stateMap[idx] === 0) {
        stateMap[idx] = 1;
      } else if (s.type === 'visit') {
        stateMap[idx] = 2;
      } else if (s.type === 'path') {
        stateMap[idx] = 3;
      }
    }

    // Render frontiers
    ctx.fillStyle = colors.frontier;
    for (let y = 0; y < GRID_SIZE; y++) {
      for (let x = 0; x < GRID_SIZE; x++) {
        const idx = y * GRID_SIZE + x;
        if (stateMap[idx] === 1) {
          ctx.fillRect(x * cellW, y * cellH, cellW, cellH);
        }
      }
    }

    // Render visited
    ctx.fillStyle = colors.visited;
    for (let y = 0; y < GRID_SIZE; y++) {
      for (let x = 0; x < GRID_SIZE; x++) {
        const idx = y * GRID_SIZE + x;
        if (stateMap[idx] === 2) {
          ctx.fillRect(x * cellW, y * cellH, cellW, cellH);
        }
      }
    }

    // Render path with thicker highlight per Section 5.9
    ctx.fillStyle = colors.path;
    for (let y = 0; y < GRID_SIZE; y++) {
      for (let x = 0; x < GRID_SIZE; x++) {
        const idx = y * GRID_SIZE + x;
        if (stateMap[idx] === 3) {
          ctx.fillRect(x * cellW, y * cellH, cellW, cellH);
        }
      }
    }

    // Draw start marker (filled circle with surface outline per Section 5.9)
    const drawMarker = (pt: Point, color: string, label: string) => {
      const cx = (pt.x + 0.5) * cellW;
      const cy = (pt.y + 0.5) * cellH;
      const radius = Math.max(4, Math.min(cellW, cellH) * 0.45);

      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();

      if (cellW >= 14) {
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 9px ui-sans-serif, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, cx, cy);
      }
    };

    drawMarker(startPoint, colors.start, 'S');
    drawMarker(endPoint, colors.end, 'E');
  }, [gridCells, currentStepIndex, steps, startPoint, endPoint]);

  // Request animation frame loop when running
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

  // Redraw when state or theme changes
  useEffect(() => {
    drawCanvas();
  }, [drawCanvas, theme]);

  // Handle cell click / drag
  const handleCanvasInteraction = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;

    const x = Math.floor(((clientX - rect.left) * scaleX) / (canvas.width / GRID_SIZE));
    const y = Math.floor(((clientY - rect.top) * scaleY) / (canvas.height / GRID_SIZE));

    if (x < 0 || x >= GRID_SIZE || y < 0 || y >= GRID_SIZE) return;

    if (editMode === 'start') {
      setStartPoint({ x, y });
      resetReplay();
      return;
    }

    if (editMode === 'end') {
      setEndPoint({ x, y });
      resetReplay();
      return;
    }

    const idx = y * GRID_SIZE + x;
    const nextCells = new Uint8Array(gridCells);
    const targetVal = editMode === 'wall' ? 1 : 0;

    if (nextCells[idx] !== targetVal) {
      nextCells[idx] = targetVal;
      setGridCells(nextCells);
      resetReplay();
    }
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    isMouseDownRef.current = true;
    handleCanvasInteraction(e.clientX, e.clientY);
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!isMouseDownRef.current) return;
    if (editMode === 'wall' || editMode === 'erase') {
      handleCanvasInteraction(e.clientX, e.clientY);
    }
  };

  const handleMouseUp = () => {
    isMouseDownRef.current = false;
  };

  // Run selected algorithm
  const handleRun = () => {
    const opts: AlgorithmOptions = {
      allowDiagonal,
      heuristic,
    };

    const result = runAlgorithm(
      algorithm,
      { width: GRID_SIZE, height: GRID_SIZE, cells: gridCells },
      startPoint,
      endPoint,
      opts
    );

    setSteps(result.steps);
    setCurrentStepIndex(0);
    setFound(result.found);
    setVisitedCount(result.visitedCount);
    setPathLength(result.pathLength);
    setRuntimeMs(result.runtimeMs);
    setStatus('running');
  };

  const resetReplay = () => {
    setStatus('idle');
    setSteps([]);
    setCurrentStepIndex(0);
    setFound(null);
  };

  const clearWalls = () => {
    setGridCells(new Uint8Array(GRID_SIZE * GRID_SIZE));
    resetReplay();
  };

  const generateMaze = () => {
    const next = new Uint8Array(GRID_SIZE * GRID_SIZE);
    for (let y = 0; y < GRID_SIZE; y++) {
      for (let x = 0; x < GRID_SIZE; x++) {
        if (
          (x === startPoint.x && y === startPoint.y) ||
          (x === endPoint.x && y === endPoint.y)
        ) {
          continue;
        }
        // Generate random obstacles and diagonal walls
        if (Math.random() < 0.28) {
          next[y * GRID_SIZE + x] = 1;
        }
      }
    }
    setGridCells(next);
    resetReplay();
  };

  return (
    <div className="flex flex-col h-screen w-screen overflow-hidden bg-bg text-fg">
      {/* 1. Top Bar */}
      <header className="h-12 w-full bg-surface border-b border-line px-4 flex items-center justify-between gap-4 shrink-0 select-none z-30">
        <div className="flex items-center gap-3">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-xs text-fg-muted hover:text-fg transition-colors"
          >
            <ArrowLeft size={16} />
            <span className="hidden sm:inline">Back to Map Simulator</span>
          </Link>
          <span className="text-line-strong">|</span>
          <h1 className="text-base font-semibold text-fg">
            Algorithm Sandbox (Phase 2)
          </h1>
        </div>

        <div className="flex items-center gap-2">
          <IconButton
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            tooltip="Toggle theme"
            icon={theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
            onClick={toggleTheme}
          />
        </div>
      </header>

      {/* 2. Main Content: Center Canvas + Right Sidebar */}
      <div className="relative flex-1 flex overflow-hidden">
        {/* Canvas Area */}
        <main className="relative flex-1 h-full w-full bg-bg flex items-center justify-center p-4 overflow-auto">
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
              style={{ width: '600px', height: '600px', maxWidth: '85vw', maxHeight: '80vh' }}
            />
          </div>
        </main>

        {/* Sidebar Controls (w-80) */}
        <aside className="w-80 h-full bg-surface border-l border-line flex flex-col shrink-0 select-none overflow-y-auto p-4 space-y-4">
          {/* Card 1: Drawing Tools */}
          <Card title="1. Grid Editor" description="Click or drag on the canvas">
            <div className="space-y-3">
              <SegmentedControl<'wall' | 'erase' | 'start' | 'end'>
                value={editMode}
                onChange={setEditMode}
                size="sm"
                options={[
                  { value: 'wall', label: 'Wall' },
                  { value: 'erase', label: 'Erase' },
                  { value: 'start', label: 'Start' },
                  { value: 'end', label: 'Target' },
                ]}
              />

              <div className="grid grid-cols-2 gap-2 pt-1">
                <Button
                  variant="secondary"
                  leadingIcon={<Trash2 size={14} />}
                  onClick={clearWalls}
                >
                  Clear walls
                </Button>
                <Button
                  variant="secondary"
                  leadingIcon={<Sparkles size={14} />}
                  onClick={generateMaze}
                >
                  Random maze
                </Button>
              </div>
            </div>
          </Card>

          {/* Card 2: Algorithm Configuration */}
          <Card title="2. Algorithm" description="Select algorithm and heuristic">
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
                  { value: 'astar', label: 'A* Search' },
                  { value: 'dijkstra', label: "Dijkstra's Algorithm" },
                  { value: 'bfs', label: 'Breadth-First Search (BFS)' },
                  { value: 'dfs', label: 'Depth-First Search (DFS - Demo)' },
                  { value: 'greedy', label: 'Greedy Best-First' },
                ]}
              />

              <Toggle
                label="Allow diagonal moves"
                description="8-directional grid expansion (√2 cost)"
                checked={allowDiagonal}
                onChange={(checked) => {
                  setAllowDiagonal(checked);
                  resetReplay();
                }}
              />

              {(algorithm === 'astar' || algorithm === 'greedy') && (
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
            </div>
          </Card>

          {/* Card 3: Speed & Execution */}
          <Card title="3. Animation Speed">
            <div className="space-y-4">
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
                Run algorithm
              </Button>
            </div>
          </Card>

          {/* Card 4: Stats */}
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
                <span className="text-fg-subtle">Path length</span>
                <span className="text-lg font-mono font-medium tabular-nums text-fg mt-0.5">
                  {pathLength.toFixed(1)}{' '}
                  <span className="text-xs font-sans text-fg-subtle">cells</span>
                </span>
              </div>

              <div className="p-2.5 rounded-md border border-line bg-surface-2 flex flex-col col-span-2">
                <span className="text-fg-subtle">Pure computation time</span>
                <span className="text-lg font-mono font-medium tabular-nums text-fg mt-0.5">
                  {runtimeMs.toFixed(2)}{' '}
                  <span className="text-xs font-sans text-fg-subtle">ms</span>
                </span>
              </div>
            </div>
          </Card>
        </aside>
      </div>

      {/* 3. Bottom Timeline Bar */}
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

        {/* Scrubber slider */}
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
