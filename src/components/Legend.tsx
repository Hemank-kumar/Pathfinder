'use client';

import React, { useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { useSimStore } from '@/store/useSimStore';

export function Legend() {
  const [collapsed, setCollapsed] = useState(false);
  const viewMode = useSimStore((s) => s.viewMode);

  const roadLegendItems = [
    { label: 'Start point', color: 'var(--viz-start)', border: true },
    { label: 'End point', color: 'var(--viz-end)', border: true },
    { label: 'Newly explored', color: 'var(--viz-frontier)', border: false },
    { label: 'Explored', color: 'var(--viz-visited)', border: false },
    { label: 'Final path', color: 'var(--viz-path)', border: false },
    { label: 'Road network', color: 'var(--viz-road)', border: true },
  ];

  const gridLegendItems = [
    { label: 'Start point', color: 'var(--viz-start)', border: true },
    { label: 'End point', color: 'var(--viz-end)', border: true },
    { label: 'Final path', color: 'var(--viz-path)', border: false },
    { label: 'Current explorer', color: 'var(--viz-head)', border: true },
    { label: 'Frontier (open wave)', color: 'var(--viz-frontier)', border: false },
    { label: 'Visited streets', color: 'var(--viz-visited)', border: false },
    { label: 'Wall / blocked', color: 'var(--viz-wall)', border: false },
    { label: 'Road / walkable', color: 'var(--viz-road)', border: true },
  ];

  const legendItems = viewMode === 'road_network' ? roadLegendItems : gridLegendItems;

  return (
    <div
      role="region"
      aria-label="Algorithm color legend"
      className="bg-surface border border-line rounded-md shadow-sm p-3 text-xs text-fg w-44 select-none"
    >
      <div
        className="flex items-center justify-between cursor-pointer"
        onClick={() => setCollapsed(!collapsed)}
      >
        <span className="font-semibold text-xs text-fg">Legend</span>
        <button
          type="button"
          aria-label={collapsed ? 'Expand legend' : 'Collapse legend'}
          className="text-fg-subtle hover:text-fg p-0.5"
        >
          {collapsed ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
        </button>
      </div>

      {!collapsed && (
        <div className="mt-2.5 space-y-1.5 pt-2 border-t border-line">
          {legendItems.map((item) => (
            <div key={item.label} className="flex items-center gap-2">
              <span
                className={`w-3 h-3 rounded-sm shrink-0 ${
                  item.border ? 'border border-line-strong' : ''
                }`}
                style={{ backgroundColor: item.color }}
              />
              <span className="text-fg-muted text-[11px] truncate">
                {item.label}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default Legend;
