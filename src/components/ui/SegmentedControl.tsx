'use client';

import React from 'react';

export interface SegmentedControlOption<T extends string = string> {
  value: T;
  label: string;
  icon?: React.ReactNode;
  disabled?: boolean;
}

export interface SegmentedControlProps<T extends string = string> {
  options: SegmentedControlOption<T>[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
  size?: 'sm' | 'md';
}

export function SegmentedControl<T extends string = string>({
  options,
  value,
  onChange,
  className = '',
  size = 'md',
}: SegmentedControlProps<T>) {
  const sizeClasses = {
    sm: 'h-7 text-xs px-2',
    md: 'h-8 text-xs px-3',
  };

  return (
    <div
      role="radiogroup"
      className={`inline-flex items-center bg-surface-2 rounded-md p-0.5 w-full ${className}`}
    >
      {options.map((option) => {
        const isSelected = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={isSelected}
            disabled={option.disabled}
            onClick={() => onChange(option.value)}
            className={`flex-1 inline-flex items-center justify-center gap-1.5 rounded-[5px] font-sans transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring select-none ${
              sizeClasses[size]
            } ${
              isSelected
                ? 'bg-surface text-fg font-semibold shadow-sm'
                : 'text-fg-muted hover:text-fg font-normal'
            } ${option.disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}
          >
            {option.icon && (
              <span className="w-3.5 h-3.5 flex items-center justify-center shrink-0">
                {option.icon}
              </span>
            )}
            <span>{option.label}</span>
          </button>
        );
      })}
    </div>
  );
}
