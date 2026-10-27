/**
 * Utility to resolve canvas rendering colors dynamically from Section 5.2 CSS variables.
 * Allows canvas to automatically adapt to Light theme, Dark theme, and Color-blind palette.
 */

export interface CanvasThemeColors {
  wall: string;
  road: string;
  visited: string;
  frontier: string;
  path: string;
  start: string;
  end: string;
  head: string;
  surface: string;
}

// Fallback high-contrast values
const DEFAULT_COLORS: CanvasThemeColors = {
  wall: 'rgba(24, 24, 27, 0.55)',
  road: 'rgba(255, 255, 255, 0.10)',
  visited: '#0ea5e9',   // Vivid Sky Blue
  frontier: '#f59e0b',  // Bright Amber Gold
  path: '#10b981',      // Emerald Green
  start: '#16a34a',     // Green
  end: '#dc2626',       // Red
  head: '#ffffff',      // Pure White active traveler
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
    visited: computed.getPropertyValue('--viz-visited').trim() || DEFAULT_COLORS.visited,
    frontier: computed.getPropertyValue('--viz-frontier').trim() || DEFAULT_COLORS.frontier,
    path: computed.getPropertyValue('--viz-path').trim() || DEFAULT_COLORS.path,
    start: computed.getPropertyValue('--viz-start').trim() || DEFAULT_COLORS.start,
    end: computed.getPropertyValue('--viz-end').trim() || DEFAULT_COLORS.end,
    head: computed.getPropertyValue('--viz-head').trim() || DEFAULT_COLORS.head,
    surface: computed.getPropertyValue('--surface').trim() || DEFAULT_COLORS.surface,
  };
}
