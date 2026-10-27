'use client';

import React, { useState, useEffect } from 'react';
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
  Toast,
  Tooltip,
  Spinner,
} from '@/components/ui';
import {
  Play,
  Pause,
  RotateCcw,
  Sun,
  Moon,
  Search,
  MapPin,
  Square,
  Eye,
  ArrowLeft,
} from 'lucide-react';

export default function DesignSystemPage() {
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [cbPalette, setCbPalette] = useState(false);
  const [sliderValue, setSliderValue] = useState(250);
  const [toggleValue, setToggleValue] = useState(true);
  const [segmentedValue, setSegmentedValue] = useState<'shortest' | 'fastest'>('shortest');
  const [activeToast, setActiveToast] = useState<{ message: string; type: 'info' | 'success' | 'error' } | null>(null);

  useEffect(() => {
    const isDark = document.documentElement.classList.contains('dark');
    const isCb = document.documentElement.getAttribute('data-palette') === 'cb';
    const raf = requestAnimationFrame(() => {
      setTheme(isDark ? 'dark' : 'light');
      setCbPalette(isCb);
    });
    return () => cancelAnimationFrame(raf);
  }, []);

  const handleThemeChange = (newTheme: 'light' | 'dark') => {
    setTheme(newTheme);
    if (newTheme === 'dark') {
      document.documentElement.classList.add('dark');
      localStorage.setItem('theme', 'dark');
    } else {
      document.documentElement.classList.remove('dark');
      localStorage.setItem('theme', 'light');
    }
  };

  const handlePaletteToggle = (checked: boolean) => {
    setCbPalette(checked);
    if (checked) {
      document.documentElement.setAttribute('data-palette', 'cb');
      localStorage.setItem('palette', 'cb');
    } else {
      document.documentElement.removeAttribute('data-palette');
      localStorage.removeItem('palette');
    }
  };

  return (
    <div className="min-h-screen bg-bg text-fg p-6 sm:p-10 max-w-5xl mx-auto space-y-10">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 border-b border-line pb-6">
        <div>
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 text-xs text-fg-muted hover:text-fg transition-colors"
            >
              <ArrowLeft size={16} />
              Back to Simulator
            </Link>
          </div>
          <h1 className="text-base font-semibold text-fg mt-2">
            Design System Specification (Section 5)
          </h1>
          <p className="text-xs text-fg-subtle mt-0.5">
            Strict productivity-tool component primitives and token verification
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="w-36">
            <SegmentedControl<'light' | 'dark'>
              value={theme}
              onChange={handleThemeChange}
              options={[
                { value: 'light', label: 'Light', icon: <Sun size={14} /> },
                { value: 'dark', label: 'Dark', icon: <Moon size={14} /> },
              ]}
            />
          </div>
          <IconButton
            aria-label="Toggle Color-Blind Palette"
            tooltip="Color-blind palette"
            icon={<Eye size={18} />}
            variant={cbPalette ? 'secondary' : 'ghost'}
            onClick={() => handlePaletteToggle(!cbPalette)}
          />
        </div>
      </div>

      {/* 5.2 Color Tokens Verification */}
      <section className="space-y-4">
        <h2 className="text-sm font-semibold text-fg">1. Color Tokens</h2>
        <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-3">
          {[
            { name: 'Surface', bg: 'bg-surface', border: 'border-line', text: 'text-fg' },
            { name: 'Surface 2', bg: 'bg-surface-2', border: 'border-line', text: 'text-fg' },
            { name: 'Surface 3', bg: 'bg-surface-3', border: 'border-line', text: 'text-fg' },
            { name: 'Primary', bg: 'bg-primary', border: 'border-transparent', text: 'text-primary-fg' },
            { name: 'Success Bg', bg: 'bg-success-bg', border: 'border-success/20', text: 'text-success' },
            { name: 'Danger Bg', bg: 'bg-danger-bg', border: 'border-danger/20', text: 'text-danger' },
          ].map((item) => (
            <div
              key={item.name}
              className={`p-3 rounded-md border ${item.bg} ${item.border} ${item.text} text-xs flex flex-col justify-between h-20`}
            >
              <span className="font-semibold">{item.name}</span>
              <span className="text-[11px] opacity-75">Token match</span>
            </div>
          ))}
        </div>

        {/* Canvas Visualizer Color Tokens */}
        <div className="space-y-2 pt-2">
          <span className="text-xs text-fg-subtle">
            Canvas Visualization Tokens (--viz-*)
          </span>
          <div className="grid grid-cols-2 sm:grid-cols-7 gap-2">
            {[
              { label: 'Start', color: 'var(--viz-start)' },
              { label: 'End', color: 'var(--viz-end)' },
              { label: 'Path', color: 'var(--viz-path)' },
              { label: 'Frontier', color: 'var(--viz-frontier)' },
              { label: 'Visited', color: 'var(--viz-visited)' },
              { label: 'Wall', color: 'var(--viz-wall)' },
              { label: 'Road', color: 'var(--viz-road)' },
            ].map((v) => (
              <div
                key={v.label}
                className="flex items-center gap-2 p-2 rounded-md border border-line bg-surface text-xs"
              >
                <span
                  className="w-3.5 h-3.5 rounded-sm shrink-0 border border-line"
                  style={{ backgroundColor: v.color }}
                />
                <span className="text-fg-muted truncate">{v.label}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 5.3 Typography Verification */}
      <section className="space-y-4">
        <h2 className="text-sm font-semibold text-fg">2. Typography</h2>
        <Card className="space-y-3">
          <div className="flex items-baseline justify-between border-b border-line pb-2">
            <span className="text-base font-semibold text-fg">
              Page / App Title (text-base font-semibold)
            </span>
            <span className="text-xs font-mono text-fg-subtle">16px / 600</span>
          </div>
          <div className="flex items-baseline justify-between border-b border-line pb-2">
            <span className="text-sm font-semibold text-fg">
              Section Heading (text-sm font-semibold)
            </span>
            <span className="text-xs font-mono text-fg-subtle">14px / 600</span>
          </div>
          <div className="flex items-baseline justify-between border-b border-line pb-2">
            <span className="text-sm font-normal text-fg-muted">
              Body & Control Labels (text-sm font-normal)
            </span>
            <span className="text-xs font-mono text-fg-subtle">14px / 400</span>
          </div>
          <div className="flex items-baseline justify-between border-b border-line pb-2">
            <span className="text-xs font-normal text-fg-subtle">
              Small Hints, Legend & Captions (text-xs font-normal)
            </span>
            <span className="text-xs font-mono text-fg-subtle">12px / 400</span>
          </div>
          <div className="flex items-baseline justify-between">
            <span className="text-lg font-mono font-medium tabular-nums text-fg">
              4,310 nodes · 1.25 km · 14.8 ms (font-mono tabular-nums)
            </span>
            <span className="text-xs font-mono text-fg-subtle">18px / 500</span>
          </div>
        </Card>
      </section>

      {/* 5.7 UI Primitives */}
      <section className="space-y-6">
        <h2 className="text-sm font-semibold text-fg">3. Component Primitives</h2>

        {/* Buttons & IconButtons */}
        <Card title="Buttons & IconButtons" description="Height 36px (h-9), rounded-md (6px), 150ms transition">
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="primary" leadingIcon={<Play size={16} />}>
              Run algorithm
            </Button>
            <Button variant="secondary" leadingIcon={<Pause size={16} />}>
              Pause
            </Button>
            <Tooltip content="Reset simulation state (R)">
              <Button variant="ghost" leadingIcon={<RotateCcw size={16} />}>
                Reset
              </Button>
            </Tooltip>
            <Button variant="secondary" loading>
              Computing path
            </Button>
            <Button variant="primary" disabled>
              Disabled action
            </Button>
          </div>

          <div className="flex items-center gap-3 pt-4 border-t border-line mt-4">
            <IconButton
              aria-label="Search"
              tooltip="Search city"
              icon={<Search size={18} />}
            />
            <IconButton
              aria-label="Select Area"
              tooltip="Select rectangle"
              variant="secondary"
              icon={<Square size={18} />}
            />
            <IconButton
              aria-label="Map Marker"
              tooltip="Place marker"
              shape="circle"
              variant="surface"
              icon={<MapPin size={18} />}
            />
            <IconButton
              aria-label="Disabled Icon"
              disabled
              icon={<RotateCcw size={18} />}
            />
            <div className="flex items-center gap-2 text-xs text-fg-subtle ml-2">
              <Spinner size={16} />
              <span>Inline Spinner</span>
            </div>
          </div>
        </Card>

        {/* Form Controls */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Card title="Inputs & Select" description="Native accessible select with focus ring">
            <div className="space-y-4">
              <Select
                label="Algorithm"
                options={[
                  { value: 'astar', label: 'A* Search' },
                  { value: 'dijkstra', label: "Dijkstra's Algorithm" },
                  { value: 'bfs', label: 'Breadth-First Search (BFS)' },
                  { value: 'dfs', label: 'Depth-First Search (DFS)' },
                  { value: 'greedy', label: 'Greedy Best-First' },
                ]}
              />

              <Select
                label="Heuristic (with error)"
                error="Selected heuristic is not admissible with diagonal movement"
                options={[
                  { value: 'manhattan', label: 'Manhattan' },
                  { value: 'euclidean', label: 'Euclidean' },
                  { value: 'octile', label: 'Octile' },
                ]}
              />
            </div>
          </Card>

          <Card title="Sliders & Toggles" description="Custom styled accessible controls">
            <div className="space-y-5">
              <Slider
                label="Speed"
                unit="steps/frame"
                min={1}
                max={500}
                value={sliderValue}
                onChange={setSliderValue}
              />

              <Toggle
                label="Allow diagonal movement"
                description="8-directional traversal with √2 diagonal cost"
                checked={toggleValue}
                onChange={setToggleValue}
              />

              <div className="space-y-1.5">
                <span className="text-sm font-normal text-fg-muted">Routing Mode</span>
                <SegmentedControl<'shortest' | 'fastest'>
                  value={segmentedValue}
                  onChange={setSegmentedValue}
                  options={[
                    { value: 'shortest', label: 'Shortest distance' },
                    { value: 'fastest', label: 'Fastest travel time' },
                  ]}
                />
              </div>
            </div>
          </Card>
        </div>

        {/* Badges & Toasts */}
        <Card title="Badges & Notifications" description="Status indicators and Toast toasts">
          <div className="flex flex-wrap items-center gap-2 mb-4">
            <Badge variant="neutral">Grid mode</Badge>
            <Badge variant="success" dot>Path found</Badge>
            <Badge variant="danger" dot>No path</Badge>
            <Badge variant="warning" dot>Rate limited</Badge>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-4 border-t border-line">
            <Button
              variant="secondary"
              onClick={() => setActiveToast({ message: 'Area selected (2.4 km x 1.8 km)', type: 'info' })}
            >
              Trigger Info Toast
            </Button>
            <Button
              variant="secondary"
              onClick={() => setActiveToast({ message: 'Optimal path discovered in 12.4 ms', type: 'success' })}
            >
              Trigger Success Toast
            </Button>
            <Button
              variant="secondary"
              onClick={() => setActiveToast({ message: 'Bounding box exceeds maximum 3 km limit', type: 'error' })}
            >
              Trigger Error Toast
            </Button>
          </div>
        </Card>
      </section>

      {/* Active Toast Rendering */}
      {activeToast && (
        <Toast
          message={activeToast.message}
          type={activeToast.type}
          onDismiss={() => setActiveToast(null)}
        />
      )}
    </div>
  );
}
