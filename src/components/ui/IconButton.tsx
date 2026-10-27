'use client';

import React from 'react';
import { Tooltip } from './Tooltip';

export interface IconButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  'aria-label': string;
  icon: React.ReactNode;
  variant?: 'ghost' | 'secondary' | 'surface';
  shape?: 'rounded' | 'circle';
  tooltip?: string;
  tooltipPosition?: 'top' | 'bottom' | 'left' | 'right';
}

export const IconButton = React.forwardRef<HTMLButtonElement, IconButtonProps>(
  (
    {
      'aria-label': ariaLabel,
      icon,
      variant = 'ghost',
      shape = 'rounded',
      tooltip,
      tooltipPosition = 'top',
      className = '',
      disabled,
      ...props
    },
    ref
  ) => {
    const baseClasses =
      'w-9 h-9 flex items-center justify-center transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-bg select-none shrink-0';

    const shapeClasses = {
      rounded: 'rounded-md',
      circle: 'rounded-full',
    };

    const variantClasses = {
      ghost:
        'bg-transparent text-fg-muted hover:bg-surface-2 hover:text-fg active:bg-surface-3',
      secondary:
        'bg-surface border border-line-strong text-fg hover:bg-surface-2 active:bg-surface-3',
      surface:
        'bg-surface border border-line text-fg hover:bg-surface-2 shadow-sm active:bg-surface-3',
    };

    const disabledClasses = disabled
      ? 'opacity-50 cursor-not-allowed pointer-events-none'
      : 'cursor-pointer';

    const button = (
      <button
        ref={ref}
        aria-label={ariaLabel}
        disabled={disabled}
        className={`${baseClasses} ${shapeClasses[shape]} ${variantClasses[variant]} ${disabledClasses} ${className}`}
        {...props}
      >
        <span className="flex items-center justify-center w-5 h-5 [&>svg]:w-5 [&>svg]:h-5">
          {icon}
        </span>
      </button>
    );

    if (tooltip) {
      return (
        <Tooltip content={tooltip} position={tooltipPosition}>
          {button}
        </Tooltip>
      );
    }

    return button;
  }
);

IconButton.displayName = 'IconButton';
