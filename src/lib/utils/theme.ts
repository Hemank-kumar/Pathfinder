/**
 * Utility to resolve canvas rendering colors dynamically from Section 5.2 CSS variables.
 * Allows canvas to automatically adapt to Light theme, Dark theme, and Color-blind palette.
 */

export interface CanvasThemeColors {
  wall: string;
  road: string;
  inaccessible: string;
  visited: string;
  frontier: string;
  reverseVisited: string;
  reverseFrontier: string;
  shared: string;
  candidate: string;
  path: string;
  start: string;
  end: string;
  head: string;
  surface: string;
}

const DEFAULT_COLORS: CanvasThemeColors = {
  wall: 'rgba(24, 24, 27, 0.55)',
  road: 'rgba(148, 163, 184, 0.22)',
  inaccessible: 'rgba(71, 85, 105, 0.14)',
  visited: '#06b6d4',         // Forward explored: cyan
  frontier: '#facc15',        // Forward frontier: bright yellow
  reverseVisited: '#8b5cf6',  // Reverse explored: purple
  reverseFrontier: '#d946ef', // Reverse frontier: magenta
  shared: '#ffffff',          // Shared explored: white highlight
  candidate: '#f59e0b',       // Candidate route: amber
  path: '#10b981',            // Final optimal route: bright green
  start: '#16a34a',           // Green
  end: '#dc2626',             // Red
  head: '#ffffff',            // Meeting point / active pointer
  surface: '#ffffff',
};

/**
 * Bulletproof CSS color parser converting hex or rgb/rgba strings to [r, g, b].
 */
export function parseRgb(colorStr: string, defaultR = 255, defaultG = 255, defaultB = 255): [number, number, number] {
  if (!colorStr) return [defaultR, defaultG, defaultB];

  const trimmed = colorStr.trim();
  if (trimmed.startsWith('#')) {
    const hex = trimmed.slice(1);
    if (hex.length === 6) {
      return [
        parseInt(hex.slice(0, 2), 16),
        parseInt(hex.slice(2, 4), 16),
        parseInt(hex.slice(4, 6), 16),
      ];
    }
    if (hex.length === 3) {
      return [
        parseInt(hex[0] + hex[0], 16),
        parseInt(hex[1] + hex[1], 16),
        parseInt(hex[2] + hex[2], 16),
      ];
    }
  }

  const match = trimmed.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  if (match) {
    return [parseInt(match[1], 10), parseInt(match[2], 10), parseInt(match[3], 10)];
  }

  return [defaultR, defaultG, defaultB];
}

/**
 * Read current CSS variable values from document root.
 */
export function getCanvasThemeColors(): CanvasThemeColors {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return DEFAULT_COLORS;
  }

  const computed = getComputedStyle(document.documentElement);

  return {
    wall: computed.getPropertyValue('--viz-wall').trim() || DEFAULT_COLORS.wall,
    road: computed.getPropertyValue('--viz-road').trim() || DEFAULT_COLORS.road,
    inaccessible:
      computed.getPropertyValue('--viz-inaccessible').trim() || DEFAULT_COLORS.inaccessible,
    visited: computed.getPropertyValue('--viz-visited').trim() || DEFAULT_COLORS.visited,
    frontier: computed.getPropertyValue('--viz-frontier').trim() || DEFAULT_COLORS.frontier,
    reverseVisited:
      computed.getPropertyValue('--viz-rev-visited').trim() || DEFAULT_COLORS.reverseVisited,
    reverseFrontier:
      computed.getPropertyValue('--viz-rev-frontier').trim() || DEFAULT_COLORS.reverseFrontier,
    shared: computed.getPropertyValue('--viz-shared').trim() || DEFAULT_COLORS.shared,
    candidate: computed.getPropertyValue('--viz-candidate').trim() || DEFAULT_COLORS.candidate,
    path: computed.getPropertyValue('--viz-path').trim() || DEFAULT_COLORS.path,
    start: computed.getPropertyValue('--viz-start').trim() || DEFAULT_COLORS.start,
    end: computed.getPropertyValue('--viz-end').trim() || DEFAULT_COLORS.end,
    head: computed.getPropertyValue('--viz-head').trim() || DEFAULT_COLORS.head,
    surface: computed.getPropertyValue('--surface').trim() || DEFAULT_COLORS.surface,
  };
}
