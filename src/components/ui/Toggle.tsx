'use client';

import React from 'react';

export interface ToggleProps {
  label: string;
  description?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  id?: string;
  className?: string;
}

export function Toggle({
  label,
  description,
  checked,
  onChange,
  disabled = false,
  id,
  className = '',
}: ToggleProps) {
  const generatedId = React.useId();
  const toggleId = id || generatedId;

  return (
    <div
      className={`flex items-center justify-between gap-3 py-1 cursor-pointer select-none ${
        disabled ? 'opacity-50 cursor-not-allowed' : ''
      } ${className}`}
      onClick={() => {
        if (!disabled) onChange(!checked);
      }}
    >
      <div className="flex flex-col">
        <label
          htmlFor={toggleId}
          className="text-sm font-normal text-fg-muted cursor-pointer"
        >
          {label}
        </label>
        {description && (
          <span className="text-xs text-fg-subtle">{description}</span>
        )}
      </div>

      <button
        type="button"
        role="switch"
        id={toggleId}
        aria-checked={checked}
        disabled={disabled}
        onClick={(e) => {
          e.stopPropagation();
          if (!disabled) onChange(!checked);
        }}
        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-bg ${
          checked ? 'bg-primary' : 'bg-surface-3'
        }`}
      >
        <span
          className={`inline-block h-4 w-4 rounded-full bg-surface shadow-sm transition-transform duration-150 ${
            checked ? 'translate-x-4.5' : 'translate-x-0.5'
          }`}
        />
      </button>
    </div>
  );
}
