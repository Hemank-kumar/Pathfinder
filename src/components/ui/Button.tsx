'use client';

import React from 'react';
import { Spinner } from './Spinner';

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost';
  loading?: boolean;
  leadingIcon?: React.ReactNode;
  trailingIcon?: React.ReactNode;
  fullWidth?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      variant = 'secondary',
      loading = false,
      leadingIcon,
      trailingIcon,
      fullWidth = false,
      className = '',
      children,
      disabled,
      ...props
    },
    ref
  ) => {
    const baseClasses =
      'inline-flex items-center justify-center gap-2 h-9 px-3 text-sm rounded-md transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-bg select-none';

    const variantClasses = {
      primary:
        'bg-primary text-primary-fg hover:bg-primary-hover active:bg-primary-hover font-semibold',
      secondary:
        'bg-surface border border-line-strong text-fg hover:bg-surface-2 active:bg-surface-3 font-normal',
      ghost:
        'bg-transparent text-fg-muted hover:bg-surface-2 hover:text-fg active:bg-surface-3 font-normal',
    };

    const disabledClasses =
      disabled || loading
        ? 'opacity-50 cursor-not-allowed pointer-events-none'
        : 'cursor-pointer';

    const widthClass = fullWidth ? 'w-full' : '';
    const variantClass = variantClasses[variant] || variantClasses.secondary;

    return (
      <button
        ref={ref}
        disabled={disabled || loading}
        className={`${baseClasses} ${variantClass} ${disabledClasses} ${widthClass} ${className}`.trim()}
        {...props}
      >
        {loading ? (
          <Spinner
            size={16}
            className={variant === 'primary' ? 'text-primary-fg' : 'text-fg-muted'}
          />
        ) : (
          leadingIcon && (
            <span className="shrink-0 flex items-center justify-center">
              {leadingIcon}
            </span>
          )
        )}
        <span>{children}</span>
        {!loading && trailingIcon && (
          <span className="shrink-0 flex items-center justify-center">
            {trailingIcon}
          </span>
        )}
      </button>
    );
  }
);

Button.displayName = 'Button';
