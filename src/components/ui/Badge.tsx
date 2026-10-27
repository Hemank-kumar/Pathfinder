import React from 'react';

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: 'neutral' | 'success' | 'danger' | 'warning';
  dot?: boolean;
}

export function Badge({
  variant = 'neutral',
  dot = false,
  children,
  className = '',
  ...props
}: BadgeProps) {
  const variantClasses = {
    neutral: 'bg-surface-2 text-fg-muted border border-line',
    success: 'bg-success-bg text-success border border-success/20',
    danger: 'bg-danger-bg text-danger border border-danger/20',
    warning: 'bg-warning-bg text-warning border border-warning/20',
  };

  const dotClasses = {
    neutral: 'bg-fg-muted',
    success: 'bg-success',
    danger: 'bg-danger',
    warning: 'bg-warning',
  };

  const badgeClass = variantClasses[variant] || variantClasses.neutral;
  const dotClass = dotClasses[variant] || dotClasses.neutral;

  return (
    <span
      className={`inline-flex items-center gap-1.5 text-xs font-normal rounded-full px-2 py-0.5 select-none ${badgeClass} ${className}`.trim()}
      {...props}
    >
      {dot && (
        <span
          className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotClass}`}
          aria-hidden="true"
        />
      )}
      {children}
    </span>
  );
}
