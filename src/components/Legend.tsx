'use client';

import React, { useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';

export function Legend() {
  const [collapsed, setCollapsed] = useState(false);

  const legendItems = [
    { label: 'Start point', color: 'var(--viz-start)', border: true },
    { label: 'End point', color: 'var(--viz-end)', border: true },
    { label: 'Forward frontier (→)', color: 'var(--viz-frontier)', border: false },
    { label: 'Forward explored (→)', color: 'var(--viz-visited)', border: false },
    { label: 'Reverse frontier (←)', color: '#d946ef', border: false },
    { label: 'Reverse explored (←)', color: '#8b5cf6', border: false },
    { label: 'Frontiers met / bridge', color: '#22d3ee', border: false },
    { label: 'Final route', color: 'var(--viz-path)', border: false },
    { label: 'Street network', color: 'var(--viz-road)', border: true },
  ];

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
