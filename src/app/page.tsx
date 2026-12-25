'use client';

import React, { useEffect } from 'react';
import dynamic from 'next/dynamic';
import { TopBar } from '@/components/TopBar';
import { HomeWorkspaceStrip } from '@/components/HomeWorkspaceStrip';
import { HomeLaunchpad } from '@/components/HomeLaunchpad';
import { Sidebar } from '@/components/Sidebar';
import { TimelineBar } from '@/components/TimelineBar';
import { Legend } from '@/components/Legend';
import { DebugPanel } from '@/components/DebugPanel';
import { Spinner, Toast } from '@/components/ui';
import { useSimStore } from '@/store/useSimStore';
import { X } from 'lucide-react';

// Dynamically import MapView to prevent SSR window reference errors
const MapView = dynamic(() => import('@/components/MapView'), {
  ssr: false,
  loading: () => (
    <div className="w-full h-full flex flex-col items-center justify-center bg-bg text-fg gap-2">
      <div className="p-4 bg-surface border border-line rounded-md shadow-sm flex items-center gap-3">
        <Spinner size={18} />
        <span className="text-xs font-normal text-fg-muted">
          Loading map engine...
        </span>
      </div>
    </div>
  ),
});

export default function SimulatorPage() {
  const mobileSheetOpen = useSimStore((s) => s.mobileSheetOpen);
  const setMobileSheetOpen = useSimStore((s) => s.setMobileSheetOpen);
  const toastMessage = useSimStore((s) => s.toastMessage);
  const setToastMessage = useSimStore((s) => s.setToastMessage);

  // Restore persisted direction preference and last road box/extract on mount
  useEffect(() => {
    const store = useSimStore.getState();
    store.restoreDirectionPreference();
    void store.restoreLastBoxFromCache();
  }, []);

  // Keyboard shortcuts for drawing box (B), running/replaying (R), playback (Space/Arrows), and cancel (Esc)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT')
      ) {
        return;
      }

      const state = useSimStore.getState();
      if (e.code === 'Space' && state.graphRun) {
        e.preventDefault();
        state.setIsPlaying(!state.isPlaying);
      } else if (e.code === 'ArrowRight' && state.graphRun) {
        e.preventDefault();
        state.stepPlayback(25);
      } else if (e.code === 'ArrowLeft' && state.graphRun) {
        e.preventDefault();
        state.stepPlayback(-25);
      } else if ((e.key === 'b' || e.key === 'B') && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        state.setIsDrawingBox(!state.isDrawingBox);
      } else if ((e.key === 'r' || e.key === 'R') && !e.ctrlKey && !e.metaKey) {
        if (state.startNodeId !== null && (state.fullSweepMode || state.endNodeId !== null)) {
          if (!state.graphRun || state.status === 'ready') {
            state.runGraphSearch();
          } else {
            state.setPlaybackIndex(0);
            state.setIsPlaying(true);
            state.setStatus('running');
          }
        } else if (state.graphRun) {
          state.setPlaybackIndex(0);
          state.setIsPlaying(true);
        }
      } else if (e.code === 'Escape') {
        if (state.isDrawingBox) {
          state.setIsDrawingBox(false);
          state.setBoxStartCoord(null);
        } else {
          state.cancelComputation();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <div className="flex flex-col h-screen w-screen overflow-hidden bg-bg text-fg">
      {/* 1. Top Bar (h-12) & Unified Workspace Dock */}
      <TopBar />
      <HomeWorkspaceStrip />

      {/* 2. Main Content: Map + Canvas (left) and Sidebar (right) */}
      <div className="relative flex-1 flex overflow-hidden">
        {/* Map View Container (fills remaining viewport) */}
        <main className="relative flex-1 h-full w-full overflow-hidden bg-bg">
          <MapView />

          {/* Interactive Feature Launchpad on initial empty home state */}
          <HomeLaunchpad />

          {/* Floating Legend in bottom-left (Section 5.5) */}
          <div className="absolute bottom-4 left-4 z-20 pointer-events-auto">
            <Legend />
          </div>

          {/* Debug Diagnostic Panel (Part B1) */}
          <DebugPanel />

          {/* Toast Notification (e.g. snapping alert, no path alert) */}
          {toastMessage && (
            <Toast
              message={toastMessage}
              type={
                toastMessage.toLowerCase().includes('no ') ||
                toastMessage.toLowerCase().includes('error') ||
                toastMessage.toLowerCase().includes('blocked')
                  ? 'error'
                  : 'info'
              }
              onDismiss={() => setToastMessage(null)}
              durationMs={5000}
            />
          )}
        </main>

        {/* Desktop Sidebar (w-80, hidden on mobile < 1024px) */}
        <div className="hidden lg:block h-full">
          <Sidebar />
        </div>
      </div>

      {/* 3. Bottom Timeline Bar (h-12) */}
      <TimelineBar />

      {/* Mobile Bottom Sheet (< 1024px) per Section 5.5 */}
      {mobileSheetOpen && (
        <div className="lg:hidden fixed inset-0 z-40 flex flex-col justify-end pointer-events-none">
          {/* Backdrop overlay */}
          <div
            className="absolute inset-0 bg-fg/20 pointer-events-auto transition-opacity duration-150"
            onClick={() => setMobileSheetOpen(false)}
          />

          {/* Bottom Sheet Container (max height 60vh) */}
          <div className="relative w-full max-h-[60vh] bg-surface border-t border-line shadow-sm pointer-events-auto flex flex-col overflow-hidden animate-in slide-in-from-bottom duration-200">
            {/* Sheet Drag Handle & Close */}
            <div className="w-full px-4 py-2 border-b border-line flex items-center justify-between shrink-0">
              <div className="w-10 h-1 bg-surface-3 rounded-full mx-auto -mr-2" />
              <button
                type="button"
                onClick={() => setMobileSheetOpen(false)}
                aria-label="Close controls sheet"
                className="text-fg-subtle hover:text-fg p-1 rounded"
              >
                <X size={16} />
              </button>
            </div>

            {/* Reusable Sidebar Content inside Sheet */}
            <div className="flex-1 overflow-y-auto">
              <Sidebar />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
