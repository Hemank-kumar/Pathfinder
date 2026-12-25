'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  BookOpen,
  Pause,
  Play,
  RotateCcw,
  SkipBack,
  SkipForward,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  Select,
  Toggle,
} from '@/components/ui';
import {
  EducationalTrace,
  LearnAlgorithmId,
  buildEducationalTrace,
} from '@/domain/learn/educationalEngine';
import { Point } from '@/lib/algorithms/types';
import { getCanvasThemeColors } from '@/lib/utils/theme';

const LEARN_SIZE = 12;

function createTrapGrid(): Uint8Array {
  const cells = new Uint8Array(LEARN_SIZE * LEARN_SIZE);
  // Concave wall barrier demonstrating Greedy trap vs A*/Dijkstra optimal detour
  for (let y = 2; y <= 9; y++) cells[y * LEARN_SIZE + 6] = 1;
  for (let x = 3; x <= 6; x++) {
    cells[2 * LEARN_SIZE + x] = 1;
    cells[9 * LEARN_SIZE + x] = 1;
  }
  return cells;
}

export default function LearnPage() {
  const [algorithm, setAlgorithm] = useState<LearnAlgorithmId>('astar');
  const [allowDiagonal, setAllowDiagonal] = useState(false);
  const [heuristic, setHeuristic] = useState<'manhattan' | 'euclidean' | 'octile'>('manhattan');
  const [cells, setCells] = useState<Uint8Array>(() => createTrapGrid());
  const [start] = useState<Point>({ x: 2, y: 5 });
  const [end] = useState<Point>({ x: 9, y: 5 });

  const [stepIdx, setStepIdx] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [inspectedCell, setInspectedCell] = useState<Point | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const trace: EducationalTrace = useMemo(() => {
    return buildEducationalTrace(
      algorithm,
      { width: LEARN_SIZE, height: LEARN_SIZE, cells },
      start,
      end,
      allowDiagonal,
      heuristic
    );
  }, [algorithm, cells, start, end, allowDiagonal, heuristic]);

  const currentFrame = trace.frames[Math.min(stepIdx, Math.max(0, trace.frames.length - 1))];

  useEffect(() => {
    if (!isPlaying) return;
    const timer = setInterval(() => {
      setStepIdx((prev) => {
        if (prev + 1 >= trace.frames.length) {
          setIsPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, 240);
    return () => clearInterval(timer);
  }, [isPlaying, trace.frames.length]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !currentFrame) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const colors = getCanvasThemeColors();
    const cellPx = canvas.width / LEARN_SIZE;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const visitedSet = new Set(currentFrame.visitedKeys);
    const frontierSet = new Set(currentFrame.frontier.map((f) => `${f.x},${f.y}`));
    const pathSet = new Set(currentFrame.path.map((p) => `${p.x},${p.y}`));

    for (let y = 0; y < LEARN_SIZE; y++) {
      for (let x = 0; x < LEARN_SIZE; x++) {
        const key = `${x},${y}`;
        if (cells[y * LEARN_SIZE + x] === 1) {
          ctx.fillStyle = colors.wall;
        } else if (pathSet.has(key)) {
          ctx.fillStyle = colors.path;
        } else if (visitedSet.has(key)) {
          ctx.fillStyle = colors.visited;
        } else if (frontierSet.has(key)) {
          ctx.fillStyle = colors.frontier;
        } else {
          continue;
        }
        ctx.fillRect(x * cellPx, y * cellPx, cellPx, cellPx);
      }
    }

    // Grid lines
    ctx.strokeStyle = colors.road;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 0; i <= LEARN_SIZE; i++) {
      ctx.moveTo(i * cellPx, 0);
      ctx.lineTo(i * cellPx, canvas.height);
      ctx.moveTo(0, i * cellPx);
      ctx.lineTo(canvas.width, i * cellPx);
    }
    ctx.stroke();

    // Parent pointers (subtle lines toward parent center)
    ctx.strokeStyle = colors.surface;
    ctx.lineWidth = 1.5;
    Object.entries(currentFrame.parents).forEach(([k, parent]) => {
      const [cx, cy] = k.split(',').map(Number);
      const sx = (cx + 0.5) * cellPx;
      const sy = (cy + 0.5) * cellPx;
      const px = (parent.px + 0.5) * cellPx;
      const py = (parent.py + 0.5) * cellPx;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx + (px - sx) * 0.45, sy + (py - sy) * 0.45);
      ctx.stroke();
    });

    // Current active node highlight
    if (currentFrame.currentNode) {
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2.5;
      ctx.strokeRect(
        currentFrame.currentNode.x * cellPx + 2,
        currentFrame.currentNode.y * cellPx + 2,
        cellPx - 4,
        cellPx - 4
      );
    }

    // Start & End markers
    const drawPin = (pt: Point, fill: string, label: string) => {
      const cx = (pt.x + 0.5) * cellPx;
      const cy = (pt.y + 0.5) * cellPx;
      ctx.beginPath();
      ctx.arc(cx, cy, cellPx * 0.34, 0, Math.PI * 2);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 11px ui-sans-serif, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, cx, cy);
    };
    drawPin(start, colors.start, 'S');
    drawPin(end, colors.end, 'E');
  }, [cells, currentFrame, start, end]);

  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = Math.floor(((e.clientX - rect.left) * LEARN_SIZE) / rect.width);
    const y = Math.floor(((e.clientY - rect.top) * LEARN_SIZE) / rect.height);
    if (x < 0 || x >= LEARN_SIZE || y < 0 || y >= LEARN_SIZE) return;

    setInspectedCell({ x, y });
    if ((x === start.x && y === start.y) || (x === end.x && y === end.y)) return;

    const next = new Uint8Array(cells);
    next[y * LEARN_SIZE + x] = next[y * LEARN_SIZE + x] === 1 ? 0 : 1;
    setCells(next);
    setIsPlaying(false);
    setStepIdx(0);
  };

  const inspectKey = inspectedCell ? `${inspectedCell.x},${inspectedCell.y}` : null;
  const inspectedScore = inspectKey ? currentFrame?.scores[inspectKey] : undefined;
  const inspectedParent = inspectKey ? currentFrame?.parents[inspectKey] : undefined;

  return (
    <div className="h-screen w-screen bg-bg text-fg flex flex-col overflow-hidden">
      <header className="h-12 w-full bg-surface border-b border-line px-4 flex items-center justify-between gap-4 shrink-0 z-20">
        <div className="flex items-center gap-3">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-xs text-fg-muted hover:text-fg transition-colors"
          >
            <ArrowLeft size={16} />
            <span>Simulator</span>
          </Link>
          <span className="text-line-strong">|</span>
          <h1 className="text-base font-semibold text-fg">Interactive Learning Mode</h1>
          <Badge variant="neutral" className="hidden sm:inline-flex text-[10px]">
            Step-by-Step Pseudocode & State Inspector
          </Badge>
        </div>

        <div className="flex items-center gap-2 text-xs">
          <Link
            href="/sandbox"
            className="px-2.5 py-1 rounded border border-line bg-surface-2 hover:text-primary transition-colors"
          >
            Open Full Grid Lab
          </Link>
        </div>
      </header>

      <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 min-h-0 overflow-y-auto p-4 gap-4">
        {/* Column 1: Grid + Step Controls */}
        <div className="lg:col-span-5 space-y-4">
          <Card
            title="Interactive 12×12 Inspection Grid"
            description="Click cells to toggle walls & inspect scores; parent arrows point to predecessor"
          >
            <div className="space-y-3">
              <div className="flex justify-center">
                <canvas
                  ref={canvasRef}
                  width={420}
                  height={420}
                  onClick={handleCanvasClick}
                  className="border border-line rounded cursor-pointer bg-surface-2 max-w-full"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <Select
                  label="Algorithm"
                  value={algorithm}
                  onChange={(e) => {
                    setAlgorithm(e.target.value as LearnAlgorithmId);
                    setIsPlaying(false);
                    setStepIdx(0);
                  }}
                  options={[
                    { value: 'astar', label: 'A* Search' },
                    { value: 'dijkstra', label: "Dijkstra's" },
                    { value: 'greedy', label: 'Greedy Best-First' },
                    { value: 'bfs', label: 'Breadth-First (BFS)' },
                    { value: 'dfs', label: 'Depth-First (DFS)' },
                  ]}
                />

                <Select
                  label="Heuristic"
                  value={heuristic}
                  onChange={(e) => {
                    setHeuristic(e.target.value as 'manhattan' | 'euclidean' | 'octile');
                    setIsPlaying(false);
                    setStepIdx(0);
                  }}
                  options={[
                    { value: 'manhattan', label: 'Manhattan' },
                    { value: 'euclidean', label: 'Euclidean' },
                    { value: 'octile', label: 'Octile' },
                  ]}
                />
              </div>

              <div className="flex items-center justify-between gap-2">
                <Toggle
                  label="8-dir diagonal"
                  checked={allowDiagonal}
                  onChange={(v) => {
                    setAllowDiagonal(v);
                    setIsPlaying(false);
                    setStepIdx(0);
                  }}
                />
                <Button
                  variant="ghost"
                  onClick={() => {
                    setCells(createTrapGrid());
                    setIsPlaying(false);
                    setStepIdx(0);
                  }}
                >
                  Load U-Trap
                </Button>
              </div>

              {/* Step Controls */}
              <div className="pt-2 border-t border-line space-y-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    variant="primary"
                    leadingIcon={isPlaying ? <Pause size={14} /> : <Play size={14} />}
                    onClick={() => setIsPlaying((p) => !p)}
                  >
                    {isPlaying ? 'Pause' : 'Auto Step'}
                  </Button>
                  <Button
                    variant="secondary"
                    leadingIcon={<SkipBack size={14} />}
                    onClick={() => {
                      setIsPlaying(false);
                      setStepIdx((p) => Math.max(0, p - 1));
                    }}
                  >
                    Prev
                  </Button>
                  <Button
                    variant="secondary"
                    leadingIcon={<SkipForward size={14} />}
                    onClick={() => {
                      setIsPlaying(false);
                      setStepIdx((p) => Math.min(trace.frames.length - 1, p + 1));
                    }}
                  >
                    Next
                  </Button>
                  <Button
                    variant="ghost"
                    leadingIcon={<RotateCcw size={14} />}
                    onClick={() => {
                      setIsPlaying(false);
                      setStepIdx(0);
                    }}
                  >
                    Reset
                  </Button>
                </div>

                <div className="flex items-center gap-2 text-xs font-mono text-fg-subtle">
                  <input
                    type="range"
                    aria-label="Educational trace step"
                    min={0}
                    max={Math.max(0, trace.frames.length - 1)}
                    value={stepIdx}
                    onChange={(e) => {
                      setIsPlaying(false);
                      setStepIdx(Number(e.target.value));
                    }}
                    className="flex-1 accent-[var(--primary)]"
                  />
                  <span>
                    {stepIdx + 1} / {trace.frames.length}
                  </span>
                </div>
              </div>
            </div>
          </Card>
        </div>

        {/* Column 2: Pseudocode + Current Explanation + Frontier Table */}
        <div className="lg:col-span-4 space-y-4">
          <Card
            title="Synchronized Pseudocode"
            description="Highlighted line reflects exact step action"
          >
            <pre className="text-[11px] font-mono space-y-0.5 overflow-x-auto leading-relaxed">
              {trace.pseudocode.map((line, idx) => {
                const active = currentFrame?.highlightedLine === idx + 1;
                return (
                  <div
                    key={idx}
                    className={`px-2 py-0.5 rounded ${
                      active
                        ? 'bg-primary/15 text-fg font-semibold border-l-2 border-primary'
                        : 'text-fg-muted'
                    }`}
                  >
                    {line}
                  </div>
                );
              })}
            </pre>
          </Card>

          <Card title="Current Operation & Relaxation">
            <div className="space-y-2 text-xs">
              <div className="p-2.5 rounded border border-line bg-surface-2 text-fg leading-snug">
                {currentFrame?.explanation}
              </div>

              {inspectedCell && (
                <div className="p-2 rounded border border-line text-[11px] font-mono space-y-0.5">
                  <div className="font-semibold text-fg">
                    Clicked Cell ({inspectedCell.x}, {inspectedCell.y})
                  </div>
                  {inspectedScore ? (
                    <div>
                      g={inspectedScore.g.toFixed(2)} | h={inspectedScore.h.toFixed(2)} | f=
                      {inspectedScore.f.toFixed(2)}
                    </div>
                  ) : (
                    <div className="text-fg-subtle">Not yet discovered</div>
                  )}
                  <div>
                    Parent:{' '}
                    {inspectedParent
                      ? `(${inspectedParent.px}, ${inspectedParent.py})`
                      : 'none'}
                  </div>
                </div>
              )}
            </div>
          </Card>

          <Card
            title="Live Frontier / Open Set"
            description="Top frontier candidates ordered by priority"
          >
            <div className="max-h-48 overflow-y-auto">
              <table className="w-full text-[11px] font-mono border-collapse">
                <thead>
                  <tr className="border-b border-line text-left text-fg-subtle font-sans">
                    <th className="py-1 pr-2">Node</th>
                    <th className="py-1 pr-2">g</th>
                    <th className="py-1 pr-2">h</th>
                    <th className="py-1">f</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {(currentFrame?.frontier ?? []).map((entry) => (
                    <tr key={`${entry.x},${entry.y}`}>
                      <td className="py-1 pr-2">
                        ({entry.x}, {entry.y})
                      </td>
                      <td className="py-1 pr-2">{entry.g.toFixed(2)}</td>
                      <td className="py-1 pr-2">{entry.h.toFixed(2)}</td>
                      <td className="py-1 font-semibold">{entry.f.toFixed(2)}</td>
                    </tr>
                  ))}
                  {(!currentFrame || currentFrame.frontier.length === 0) && (
                    <tr>
                      <td colSpan={4} className="py-2 text-fg-subtle font-sans">
                        Frontier empty
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        </div>

        {/* Column 3: Complexity, Optimality & Limitations */}
        <div className="lg:col-span-3 space-y-4">
          <Card
            title={trace.name}
            description="Algorithm theory & trade-offs"
            action={<BookOpen size={15} className="text-fg-subtle" />}
          >
            <div className="space-y-3 text-xs">
              <div className="p-2.5 rounded border border-line bg-surface-2 space-y-1 font-mono">
                <div>Time: {trace.complexity.time}</div>
                <div>Space: {trace.complexity.space}</div>
              </div>

              <div>
                <div className="font-semibold text-fg mb-0.5">Optimality Guarantee</div>
                <p className="text-fg-muted leading-snug">{trace.optimalitySummary}</p>
              </div>

              <div>
                <div className="font-semibold text-fg mb-0.5">Known Limitations</div>
                <p className="text-fg-muted leading-snug">{trace.limitations}</p>
              </div>

              <div>
                <div className="font-semibold text-fg mb-0.5">Recommended Use Cases</div>
                <p className="text-fg-muted leading-snug">{trace.recommendedUseCases}</p>
              </div>

              <div className="pt-2 border-t border-line">
                <div className="font-semibold text-fg mb-0.5">Visited Count (so far)</div>
                <div className="font-mono text-base font-semibold">
                  {currentFrame?.visitedKeys.length ?? 0} cells
                </div>
              </div>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
