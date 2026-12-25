'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  BarChart3,
  BookOpen,
  Columns2,
  Compass,
  Crosshair,
  Database,
  Grid,
  Sparkles,
  TrafficCone,
  X,
} from 'lucide-react';
import { Badge, Button } from '@/components/ui';
import { pickDeterministicReachablePair } from '@/domain/comparison/comparisonEngine';
import { BUNDLED_DATASETS } from '@/infrastructure/datasets/bundledDatasets';
import { createBBoxFromCenter } from '@/lib/data/geo';
import { useSimStore } from '@/store/useSimStore';

const FEATURE_CARDS = [
  {
    href: '/compare',
    title: 'Algorithm Comparison Lab',
    desc: 'Synchronized multi-maps, fairness checks, exploration heatmaps & optimality gaps.',
    icon: Columns2,
  },
  {
    href: '/benchmark',
    title: 'Benchmarking Dashboard',
    desc: 'Web Worker p95 latencies, warm-up runs, memory stats & CSV/JSON export.',
    icon: BarChart3,
  },
  {
    href: '/scenarios',
    title: 'Dynamic Traffic Scenarios',
    desc: 'Road closures, simulated congestion & LPA* / D* Lite incremental replanning.',
    icon: TrafficCone,
  },
  {
    href: '/analysis',
    title: 'Geospatial & TSP Analysis',
    desc: 'Isochrones, component stats, OD matrices, multi-waypoints & Held-Karp TSP.',
    icon: Compass,
  },
  {
    href: '/sandbox',
    title: 'Grid Lab & Mazes',
    desc: 'Weighted terrain, JPS pruning, Recursive Division / Prim mazes & JSON I/O.',
    icon: Grid,
  },
  {
    href: '/learn',
    title: 'Interactive Learning Mode',
    desc: 'Line-by-line pseudocode highlighting, parent vectors & live g/h/f inspector.',
    icon: BookOpen,
  },
] as const;

export function HomeLaunchpad() {
  const roadGraph = useSimStore((s) => s.roadGraph);
  const gridData = useSimStore((s) => s.gridData);
  const status = useSimStore((s) => s.status);
  const center = useSimStore((s) => s.center);
  const travelProfile = useSimStore((s) => s.travelProfile);
  const loadBundledDataset = useSimStore((s) => s.loadBundledDataset);
  const fetchRoadsForBounds = useSimStore((s) => s.fetchRoadsForBounds);
  const setStartCoord = useSimStore((s) => s.setStartCoord);
  const setEndCoord = useSimStore((s) => s.setEndCoord);
  const setToastMessage = useSimStore((s) => s.setToastMessage);

  const [dismissed, setDismissed] = useState(false);
  const [busy, setBusy] = useState(false);

  // Auto-hide once any road network or raster grid is loaded, or when dismissed
  if (dismissed || roadGraph !== null || gridData !== null || status !== 'idle') {
    return null;
  }

  const handleLoadParis = async () => {
    setBusy(true);
    try {
      const ok = await loadBundledDataset(BUNDLED_DATASETS[0]);
      if (ok) {
        const g = useSimStore.getState().roadGraph;
        if (g) {
          const pair = pickDeterministicReachablePair(g, travelProfile, 42);
          if (pair) {
            setStartCoord(
              { lat: g.nodeLats[pair.startNode], lng: g.nodeLngs[pair.startNode] },
              null,
              pair.startNode
            );
            setEndCoord(
              { lat: g.nodeLats[pair.endNode], lng: g.nodeLngs[pair.endNode] },
              null,
              pair.endNode
            );
          }
          setToastMessage('Paris Offline Demo loaded — press Run road exploration.');
        }
      }
    } finally {
      setBusy(false);
    }
  };

  const handleLoadViewport = async () => {
    const bbox = createBBoxFromCenter({ lat: center[0], lng: center[1] }, 1000);
    await fetchRoadsForBounds(bbox);
  };

  return (
    <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center p-4">
      <div className="pointer-events-auto w-full max-w-2xl bg-surface border border-line rounded-md shadow-sm p-5 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold text-fg">
                Welcome to Pathfinder 2.0
              </h2>
              <Badge variant="neutral" className="text-[10px] font-mono">
                Routing &amp; Simulation Platform
              </Badge>
            </div>
            <p className="text-xs text-fg-muted leading-relaxed">
              Explore shortest-path, bidirectional, heuristic, and incremental algorithms on
              real OpenStreetMap road topology or offline bundled extracts.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setDismissed(true)}
            aria-label="Dismiss welcome launchpad"
            className="p-1 text-fg-subtle hover:text-fg rounded transition-colors shrink-0"
          >
            <X size={16} />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="primary"
            leadingIcon={<Crosshair size={14} />}
            onClick={() => void handleLoadViewport()}
          >
            Fetch Current Map Area
          </Button>
          <Button
            variant="secondary"
            loading={busy}
            leadingIcon={<Sparkles size={14} />}
            onClick={() => void handleLoadParis()}
          >
            Load Offline Paris Demo
          </Button>
          <Link
            href="/datasets"
            className="inline-flex items-center gap-1.5 h-9 px-3 rounded-md border border-line bg-surface-2 text-xs font-medium text-fg hover:bg-surface-3 transition-colors"
          >
            <Database size={14} />
            <span>Datasets</span>
          </Link>
          <button
            type="button"
            onClick={() => setDismissed(true)}
            className="ml-auto text-xs text-fg-subtle hover:text-fg underline-offset-2 hover:underline"
          >
            Explore map directly
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 pt-2 border-t border-line">
          {FEATURE_CARDS.map(({ href, title, desc, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              className="p-2.5 rounded border border-line bg-surface-2 hover:border-line-strong hover:bg-surface transition-colors space-y-1 group"
            >
              <div className="flex items-center gap-1.5 text-xs font-semibold text-fg group-hover:text-primary">
                <Icon size={13} className="text-fg-muted shrink-0" />
                <span className="truncate">{title}</span>
              </div>
              <p className="text-[11px] text-fg-subtle leading-snug">{desc}</p>
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
}
