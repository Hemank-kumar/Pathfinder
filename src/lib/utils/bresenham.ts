/**
 * Bresenham's line algorithm for integer grid rasterization.
 * Generates an optimal straight line of grid cells between (x0, y0) and (x1, y1).
 */
export function bresenhamLine(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  plot: (x: number, y: number) => void
): void {
  let cx0 = Math.round(x0);
  let cy0 = Math.round(y0);
  const cx1 = Math.round(x1);
  const cy1 = Math.round(y1);

  const dx = Math.abs(cx1 - cx0);
  const dy = Math.abs(cy1 - cy0);
  const sx = cx0 < cx1 ? 1 : -1;
  const sy = cy0 < cy1 ? 1 : -1;
  let err = dx - dy;

  while (true) {
    plot(cx0, cy0);
    if (cx0 === cx1 && cy0 === cy1) break;
    const e2 = 2 * err;
    if (e2 > -dy) {
      err -= dy;
      cx0 += sx;
    }
    if (e2 < dx) {
      err += dx;
      cy0 += sy;
    }
  }
}
