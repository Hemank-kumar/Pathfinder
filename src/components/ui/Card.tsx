import React from 'react';

export interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  title?: string;
  description?: string;
  action?: React.ReactNode;
}

export function Card({
  title,
  description,
  action,
  children,
  className = '',
  ...props
}: CardProps) {
  return (
    <div
      className={`bg-surface border border-line rounded-md p-4 transition-colors duration-150 ${className}`}
      {...props}
    >
      {(title || description || action) && (
        <div className="flex items-start justify-between gap-2 mb-3">
          <div>
            {title && (
              <h3 className="text-sm font-semibold text-fg leading-none">
                {title}
              </h3>
            )}
            {description && (
              <p className="text-xs text-fg-subtle mt-1">{description}</p>
            )}
          </div>
          {action && <div className="shrink-0">{action}</div>}
        </div>
      )}
      {children}
    </div>
  );
}
