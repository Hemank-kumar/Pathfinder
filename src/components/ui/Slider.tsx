'use client';

import React from 'react';

export interface SliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  formatValue?: (val: number) => string;
  onChange: (val: number) => void;
  disabled?: boolean;
  className?: string;
}

export function Slider({
  label,
  value,
  min,
  max,
  step = 1,
  unit = '',
  formatValue,
  onChange,
  disabled = false,
  className = '',
}: SliderProps) {
  const percentage = Math.min(
    100,
    Math.max(0, ((value - min) / (max - min)) * 100)
  );

  const displayVal = formatValue ? formatValue(value) : `${value}${unit ? ` ${unit}` : ''}`;

  return (
    <div className={`w-full flex flex-col gap-2 ${className}`}>
      <div className="flex items-center justify-between text-sm">
        <span className="text-fg-muted font-normal">{label}</span>
        <span className="font-mono text-xs tabular-nums text-fg font-medium">
          {displayVal}
        </span>
      </div>

      <div className="relative flex items-center w-full h-4">
        {/* Track background */}
        <div className="absolute w-full h-1 bg-surface-3 rounded-full overflow-hidden">
          {/* Filled part */}
          <div
            className="h-full bg-primary"
            style={{ width: `${percentage}%` }}
          />
        </div>

        {/* Native range input overlay for accessibility */}
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(Number(e.target.value))}
          className="absolute w-full h-4 opacity-0 cursor-pointer disabled:cursor-not-allowed z-10"
          aria-label={label}
        />

        {/* Custom thumb visual representation */}
        <div
          className="absolute w-4 h-4 bg-surface border border-line-strong rounded-full shadow-sm pointer-events-none transition-transform -translate-x-1/2"
          style={{ left: `${percentage}%` }}
        />
      </div>
    </div>
  );
}
