'use client';

import React, { useEffect } from 'react';
import { Info, AlertCircle, CheckCircle2, X } from 'lucide-react';

export interface ToastProps {
  id?: string;
  message: string;
  type?: 'info' | 'error' | 'success';
  onDismiss: () => void;
  durationMs?: number;
}

export function Toast({
  message,
  type = 'info',
  onDismiss,
  durationMs = 5000,
}: ToastProps) {
  useEffect(() => {
    if (durationMs > 0) {
      const timer = setTimeout(() => {
        onDismiss();
      }, durationMs);
      return () => clearTimeout(timer);
    }
  }, [durationMs, onDismiss]);

  const icons = {
    info: <Info size={16} className="text-fg-muted shrink-0" />,
    error: <AlertCircle size={16} className="text-danger shrink-0" />,
    success: <CheckCircle2 size={16} className="text-success shrink-0" />,
  };

  const isAlert = type === 'error';

  return (
    <div
      role={isAlert ? 'alert' : 'status'}
      aria-live={isAlert ? 'assertive' : 'polite'}
      className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 flex items-center gap-3 bg-surface border border-line rounded-md shadow-sm px-4 py-3 text-sm text-fg transition-all duration-150 max-w-md w-auto"
    >
      {icons[type]}
      <span className="flex-1 font-normal text-sm">{message}</span>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss message"
        className="text-fg-subtle hover:text-fg p-0.5 rounded transition-colors"
      >
        <X size={16} />
      </button>
    </div>
  );
}
