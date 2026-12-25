import { RoadGraph } from '@/lib/data/buildGraph';
import { CanvasThemeColors } from '@/lib/utils/theme';

export interface ProjectedGeometry {
  offsets: Int32Array; // length = edgeCount + 1
  points: Float32Array; // [x0, y0, x1, y1, ...]
  edgeBBoxes: Float32Array; // [minX, minY, maxX, maxY, ...] length = edgeCount * 4
}

export interface ViewportBounds {
  width: number;
  height: number;
}

/**
 * Precomputes screen pixel coordinates and bounding boxes for all road edges.
 * Re-calculated only on map pan, zoom, or resize.
 */
export function projectGraphEdges(
  graph: RoadGraph,
  projectFn: (lat: number, lng: number) => { x: number; y: number },
  dpr: number = 1
): ProjectedGeometry {
  const edgeCount = graph.edgeCount;
  const offsets = new Int32Array(edgeCount + 1);
  const edgeBBoxes = new Float32Array(edgeCount * 4);

  let totalPoints = 0;
  for (let i = 0; i < edgeCount; i++) {
    const geom = graph.edgeGeometries[i];
    totalPoints += geom ? geom.length : 2;
  }

  const points = new Float32Array(totalPoints * 2);
  let ptIdx = 0;

  for (let i = 0; i < edgeCount; i++) {
    offsets[i] = ptIdx;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    const geom = graph.edgeGeometries[i];
    if (geom && geom.length >= 2) {
      for (let p = 0; p < geom.length; p++) {
        const pt = projectFn(geom[p][0], geom[p][1]);
        const sx = pt.x * dpr;
        const sy = pt.y * dpr;
        points[ptIdx++] = sx;
        points[ptIdx++] = sy;
        if (sx < minX) minX = sx;
        if (sx > maxX) maxX = sx;
        if (sy < minY) minY = sy;
        if (sy > maxY) maxY = sy;
      }
    } else {
      const u = graph.edgeFrom[i];
      const v = graph.edgeTo[i];
      const pt1 = projectFn(graph.nodeLats[u], graph.nodeLngs[u]);
      const pt2 = projectFn(graph.nodeLats[v], graph.nodeLngs[v]);
      const x1 = pt1.x * dpr;
      const y1 = pt1.y * dpr;
      const x2 = pt2.x * dpr;
      const y2 = pt2.y * dpr;
      points[ptIdx++] = x1;
      points[ptIdx++] = y1;
      points[ptIdx++] = x2;
      points[ptIdx++] = y2;
      minX = Math.min(x1, x2);
      maxX = Math.max(x1, x2);
      minY = Math.min(y1, y2);
      maxY = Math.max(y1, y2);
    }

    const bIdx = i * 4;
    edgeBBoxes[bIdx] = minX;
    edgeBBoxes[bIdx + 1] = minY;
    edgeBBoxes[bIdx + 2] = maxX;
    edgeBBoxes[bIdx + 3] = maxY;
  }
  offsets[edgeCount] = ptIdx;

  return { offsets, points, edgeBBoxes };
}

function isEdgeInViewport(
  edgeBBoxes: Float32Array,
  edgeId: number,
  viewport: ViewportBounds,
  padPx: number = 16
): boolean {
  const bIdx = edgeId * 4;
  return !(
    edgeBBoxes[bIdx + 2] < -padPx ||
    edgeBBoxes[bIdx] > viewport.width + padPx ||
    edgeBBoxes[bIdx + 3] < -padPx ||
    edgeBBoxes[bIdx + 1] > viewport.height + padPx
  );
}

/**
 * Draws the faint background street network with viewport culling & zoom-aware detail.
 */
export function drawBaseRoadNetwork(
  ctx: CanvasRenderingContext2D,
  graph: RoadGraph,
  projected: ProjectedGeometry,
  roadColor: string,
  dpr: number = 1,
  viewport?: ViewportBounds,
  zoom?: number
): void {
  ctx.save();
  const zoomScale = zoom !== undefined ? Math.max(0.75, Math.min(1.5, (zoom - 11) * 0.15 + 0.85)) : 1.0;
  ctx.lineWidth = Math.max(1, 1.2 * zoomScale * dpr);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = roadColor;

  ctx.beginPath();
  const { offsets, points, edgeBBoxes } = projected;
  const edgeCount = graph.edgeCount;
  const skipTiny = zoom !== undefined && zoom < 13;

  for (let i = 0; i < edgeCount; i++) {
    if (viewport && !isEdgeInViewport(edgeBBoxes, i, viewport)) continue;
    if (skipTiny) {
      const bIdx = i * 4;
      if (edgeBBoxes[bIdx + 2] - edgeBBoxes[bIdx] < 1.2 && edgeBBoxes[bIdx + 3] - edgeBBoxes[bIdx + 1] < 1.2) {
        continue;
      }
    }

    const start = offsets[i];
    const end = offsets[i + 1];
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
 * Draws a batch of edges with viewport culling.
 */
export function drawBatchedEdges(
  ctx: CanvasRenderingContext2D,
  edgeIds: Int32Array | number[],
  startIndex: number,
  endIndex: number,
  projected: ProjectedGeometry,
  color: string,
  lineWidth: number = 2,
  dpr: number = 1,
  viewport?: ViewportBounds
): void {
  if (startIndex >= endIndex || edgeIds.length === 0) return;

  ctx.save();
  ctx.lineWidth = lineWidth * dpr;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = color;

  ctx.beginPath();
  const { offsets, points, edgeBBoxes } = projected;

  for (let i = startIndex; i < endIndex; i++) {
    const edgeId = edgeIds[i];
    if (edgeId < 0 || edgeId >= offsets.length - 1) continue;
    if (viewport && !isEdgeInViewport(edgeBBoxes, edgeId, viewport)) continue;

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
 * Draws the final shortest/fastest route with an underlay outline and progressive animation.
 */
export function drawFinalPathProgressive(
  ctx: CanvasRenderingContext2D,
  pathEdges: Int32Array,
  progress: number, // 0.0 to 1.0
  projected: ProjectedGeometry,
  colors: CanvasThemeColors,
  dpr: number = 1
): void {
  if (pathEdges.length === 0 || progress <= 0) return;

  const totalEdges = pathEdges.length;
  const edgesToDrawCount = Math.min(totalEdges, Math.max(1, Math.ceil(totalEdges * progress)));

  const { offsets, points } = projected;

  ctx.save();
  ctx.lineWidth = 6 * dpr;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = colors.surface;

  ctx.beginPath();
  for (let i = 0; i < edgesToDrawCount; i++) {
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

  ctx.lineWidth = 4 * dpr;
  ctx.strokeStyle = colors.path;

  ctx.beginPath();
  for (let i = 0; i < edgesToDrawCount; i++) {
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
 * Draws start and end node markers with surface outlines.
 */
export function drawNodeMarker(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  fillColor: string,
  surfaceColor: string,
  radius: number = 7,
  dpr: number = 1
): void {
  ctx.save();
  const r = radius * dpr;
  const outlineWidth = 2 * dpr;

  ctx.beginPath();
  ctx.arc(x * dpr, y * dpr, r + outlineWidth, 0, Math.PI * 2);
  ctx.fillStyle = surfaceColor;
  ctx.fill();

  ctx.beginPath();
  ctx.arc(x * dpr, y * dpr, r, 0, Math.PI * 2);
  ctx.fillStyle = fillColor;
  ctx.fill();

  ctx.restore();
}
