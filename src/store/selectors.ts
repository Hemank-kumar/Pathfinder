import { useShallow } from 'zustand/react/shallow';
import { useSimStore } from './useSimStore';

/**
 * Narrow domain-scoped selector hooks to prevent unrelated component re-renders.
 */

export function useMapState() {
  return useSimStore(
    useShallow((s) => ({
      center: s.center,
      zoom: s.zoom,
      flyToTarget: s.flyToTarget,
      bounds: s.bounds,
      isDrawingBox: s.isDrawingBox,
      boxStartCoord: s.boxStartCoord,
      setFlyToTarget: s.setFlyToTarget,
      setViewport: s.setViewport,
      setBounds: s.setBounds,
      setIsDrawingBox: s.setIsDrawingBox,
      setBoxStartCoord: s.setBoxStartCoord,
    }))
  );
}

export function useGraphState() {
  return useSimStore(
    useShallow((s) => ({
      gridData: s.gridData,
      roadGraph: s.roadGraph,
      spatialIndex: s.spatialIndex,
      jobLifecycle: s.jobLifecycle,
      inspectedNode: s.inspectedNode,
      inspectedEdge: s.inspectedEdge,
      fetchRoadsForBounds: s.fetchRoadsForBounds,
      cancelRoadFetch: s.cancelRoadFetch,
      inspectNearestAt: s.inspectNearestAt,
      clearInspection: s.clearInspection,
    }))
  );
}

export function useRoutingState() {
  return useSimStore(
    useShallow((s) => ({
      viewMode: s.viewMode,
      algorithm: s.algorithm,
      algorithmOptions: s.algorithmOptions,
      costMode: s.costMode,
      travelProfile: s.travelProfile,
      startCoord: s.startCoord,
      endCoord: s.endCoord,
      startPoint: s.startPoint,
      endPoint: s.endPoint,
      startNodeId: s.startNodeId,
      endNodeId: s.endNodeId,
      compareMode: s.compareMode,
      compareAlgorithm: s.compareAlgorithm,
      graphRun: s.graphRun,
      compareRun: s.compareRun,
      simulationResult: s.simulationResult,
      finalPath: s.finalPath,
      noPathFoundReason: s.noPathFoundReason,
      setViewMode: s.setViewMode,
      setAlgorithm: s.setAlgorithm,
      setAlgorithmOptions: s.setAlgorithmOptions,
      setCostMode: s.setCostMode,
      setTravelProfile: s.setTravelProfile,
      runGraphSearch: s.runGraphSearch,
    }))
  );
}

export function usePlaybackState() {
  return useSimStore(
    useShallow((s) => ({
      status: s.status,
      isPlaying: s.isPlaying,
      playbackIndex: s.playbackIndex,
      comparePlaybackIndex: s.comparePlaybackIndex,
      currentStep: s.currentStep,
      totalSteps: s.totalSteps,
      speed: s.speed,
      eventsPerFrame: s.eventsPerFrame,
      isAutoSpeed: s.isAutoSpeed,
      pathRevealProgress: s.pathRevealProgress,
      comparePathRevealProgress: s.comparePathRevealProgress,
      elapsedTimeMs: s.elapsedTimeMs,
      compareElapsedTimeMs: s.compareElapsedTimeMs,
      primaryCompleted: s.primaryCompleted,
      compareCompleted: s.compareCompleted,
      skipToResult: s.skipToResult,
      stepPlayback: s.stepPlayback,
      resetSimulation: s.resetSimulation,
    }))
  );
}

export function usePreferencesState() {
  return useSimStore(
    useShallow((s) => ({
      themeMode: s.themeMode,
      darkMode: s.darkMode,
      colorBlindPalette: s.colorBlindPalette,
      sidebarOpen: s.sidebarOpen,
      mobileSheetOpen: s.mobileSheetOpen,
      setThemeMode: s.setThemeMode,
      syncSystemTheme: s.syncSystemTheme,
      setDarkMode: s.setDarkMode,
      toggleDarkMode: s.toggleDarkMode,
      setColorBlindPalette: s.setColorBlindPalette,
      toggleColorBlindPalette: s.toggleColorBlindPalette,
      setSidebarOpen: s.setSidebarOpen,
      toggleSidebar: s.toggleSidebar,
      setMobileSheetOpen: s.setMobileSheetOpen,
    }))
  );
}
