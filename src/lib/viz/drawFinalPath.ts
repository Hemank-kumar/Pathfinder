import { Point } from '@/lib/algorithms/types';
import { CanvasThemeColors } from '@/lib/utils/theme';
import { ProjectedGeometry } from './explorationRenderer';

export interface FinalPathDrawOptions {
  progress: number; // 0.0 to 1.0 (for reveal animation or scrub)
  colors: CanvasThemeColors;
  dpr: number;
  showPath?: boolean;
}

/**
 * Draws the persistent final path for Real Road Network mode.
 * Requirements:
 * - 4 px wide core path in --viz-path
 * - 2 px outline in surface color underneath (total 8 px width)
 * - Round joins and caps
 * - Progressive reveal from start to destination
 */
export function drawRoadFinalPath(
  ctx: CanvasRenderingContext2D,
  pathEdges: Int32Array | number[],
  projected: ProjectedGeometry,
  options: FinalPathDrawOptions
): void {
  const { progress, colors, dpr, showPath = true } = options;
  if (!showPath || pathEdges.length === 0 || progress <= 0) return;

  const totalEdges = pathEdges.length;
  const count = Math.min(totalEdges, Math.max(1, Math.ceil(totalEdges * Math.min(1.0, progress))));
  const { offsets, points } = projected;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // 1. Underlay outline (8 px = 4 px core + 2 px on each side)
  ctx.lineWidth = 8 * dpr;
  ctx.strokeStyle = colors.surface;
  ctx.beginPath();
  for (let i = 0; i < count; i++) {
    const edgeId = pathEdges[i];
    const start = offsets[edgeId];
    const end = offsets[edgeId + 1];
    if (end - start >= 4) {
      ctx.moveTo(points[start], points[start + 1]);
      for (let p = start + 2; p < end; p += 2) {
        ctx.lineTo(points[p], points[p + 1]);
      }
    }
  }
  ctx.stroke();

  // 2. High-contrast final path core (4 px wide in --viz-path with subtle glow)
  ctx.lineWidth = 4 * dpr;
  ctx.strokeStyle = colors.path;
  ctx.shadowBlur = 8 * dpr;
  ctx.shadowColor = colors.path;
  ctx.beginPath();
  for (let i = 0; i < count; i++) {
    const edgeId = pathEdges[i];
    const start = offsets[edgeId];
    const end = offsets[edgeId + 1];
    if (end - start >= 4) {
      ctx.moveTo(points[start], points[start + 1]);
      for (let p = start + 2; p < end; p += 2) {
        ctx.lineTo(points[p], points[p + 1]);
      }
    }
  }
  ctx.stroke();

  ctx.restore();
}

/**
 * Draws the persistent final path for Grid / Matrix mode.
 * Requirements:
 * - Fill path cells with --viz-path slightly inset so they read as a continuous band
 * - Connect cell centers with:
 *   - 2 px outline in surface color underneath (total 8 px width)
 *   - 4 px wide core path in --viz-path
 *   - Round joins and caps
 * - Progressive reveal from start to destination
 */
export function drawMatrixFinalPath(
  ctx: CanvasRenderingContext2D,
  path: Point[],
  cellWidthPx: number,
  cellHeightPx: number,
  options: FinalPathDrawOptions
): void {
  const { progress, colors, dpr, showPath = true } = options;
  if (!showPath || path.length === 0 || progress <= 0) return;

  const totalPoints = path.length;
  const count = Math.min(totalPoints, Math.max(1, Math.ceil(totalPoints * Math.min(1.0, progress))));

  ctx.save();

  // 1. Inset fill for path cells (subtle cell highlight)
  ctx.fillStyle = colors.path;
  const insetX = Math.max(1, cellWidthPx * 0.12);
  const insetY = Math.max(1, cellHeightPx * 0.12);

  for (let i = 0; i < count; i++) {
    const pt = path[i];
    const x = pt.x * cellWidthPx + insetX;
    const y = pt.y * cellHeightPx + insetY;
    const w = Math.max(1, cellWidthPx - insetX * 2);
    const h = Math.max(1, cellHeightPx - insetY * 2);
    ctx.fillRect(x, y, w, h);
  }

  // 2. Connect cell centers with center-to-center line
  if (count > 1) {
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // 2 px outline in surface color underneath (8 px total)
    ctx.lineWidth = 8 * dpr;
    ctx.strokeStyle = colors.surface;
    ctx.beginPath();
    ctx.moveTo((path[0].x + 0.5) * cellWidthPx, (path[0].y + 0.5) * cellHeightPx);
    for (let i = 1; i < count; i++) {
      ctx.lineTo((path[i].x + 0.5) * cellWidthPx, (path[i].y + 0.5) * cellHeightPx);
    }
    ctx.stroke();

    // 4 px wide core path in --viz-path
    ctx.lineWidth = 4 * dpr;
    ctx.strokeStyle = colors.path;
    ctx.beginPath();
    ctx.moveTo((path[0].x + 0.5) * cellWidthPx, (path[0].y + 0.5) * cellHeightPx);
    for (let i = 1; i < count; i++) {
      ctx.lineTo((path[i].x + 0.5) * cellWidthPx, (path[i].y + 0.5) * cellHeightPx);
    }
    ctx.stroke();
  }

  ctx.restore();
}
