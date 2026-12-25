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
 * Draws the static background street network split between profile-accessible roads
 * and profile-inaccessible roads (visualized in dark muted gray) with viewport culling.
 */
export function drawBaseRoadNetwork(
  ctx: CanvasRenderingContext2D,
  graph: RoadGraph,
  projected: ProjectedGeometry,
  roadColor: string,
  dpr: number = 1,
  viewport?: ViewportBounds,
  zoom?: number,
  profile?: 'driving' | 'cycling' | 'walking',
  inaccessibleColor?: string
): void {
  ctx.save();
  const zoomScale = zoom !== undefined ? Math.max(0.75, Math.min(1.5, (zoom - 11) * 0.15 + 0.85)) : 1.0;
  ctx.lineWidth = Math.max(1, 1.2 * zoomScale * dpr);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const { offsets, points, edgeBBoxes } = projected;
  const edgeCount = graph.edgeCount;
  const skipTiny = zoom !== undefined && zoom < 13;
  const hasFlags =
    profile !== undefined &&
    graph.edgeFlags &&
    graph.edgeFlags.length === edgeCount;
  const flagBit = profile === 'driving' ? 1 << 4 : profile === 'cycling' ? 1 << 5 : 1 << 6;

  // 1. Inaccessible roads (dark muted gray)
  if (hasFlags && inaccessibleColor) {
    ctx.strokeStyle = inaccessibleColor;
    ctx.beginPath();
    for (let i = 0; i < edgeCount; i++) {
      if ((graph.edgeFlags[i] & flagBit) !== 0) continue;
      if (viewport && !isEdgeInViewport(edgeBBoxes, i, viewport)) continue;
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
  }

  // 2. Accessible street network
  ctx.strokeStyle = roadColor;
  ctx.beginPath();
  for (let i = 0; i < edgeCount; i++) {
    if (hasFlags && (graph.edgeFlags[i] & flagBit) === 0) continue;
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
 * Draws a dashed candidate route polyline array during exploration before optimality proof.
 */
export function drawDashedRouteEdges(
  ctx: CanvasRenderingContext2D,
  edgeIds: Int32Array | number[],
  projected: ProjectedGeometry,
  color: string,
  lineWidth: number = 3,
  dpr: number = 1,
  dashPattern: number[] = [7, 5]
): void {
  if (edgeIds.length === 0) return;
  const { offsets, points } = projected;
  ctx.save();
  ctx.lineWidth = lineWidth * dpr;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = color;
  ctx.setLineDash(dashPattern.map((d) => d * dpr));
  ctx.beginPath();
  for (let i = 0; i < edgeIds.length; i++) {
    const eid = edgeIds[i];
    if (eid < 0 || eid >= offsets.length - 1) continue;
    const start = offsets[eid];
    const end = offsets[eid + 1];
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
 * Draws a partial edge along its projected polyline using segment-length-weighted
 * interpolation up to `fraction` (0..1). Supports forward or reverse walk.
 */
export function drawPartialProjectedEdge(
  ctx: CanvasRenderingContext2D,
  edgeId: number,
  fraction: number,
  projected: ProjectedGeometry,
  color: string,
  lineWidth: number = 2.5,
  dpr: number = 1,
  viewport?: ViewportBounds,
  reverse: boolean = false,
  glow: boolean = true
): void {
  const frac = Math.max(0, Math.min(1, fraction));
  if (frac <= 0) return;

  const { offsets, points, edgeBBoxes } = projected;
  if (edgeId < 0 || edgeId >= offsets.length - 1) return;
  if (viewport && !isEdgeInViewport(edgeBBoxes, edgeId, viewport)) return;

  const start = offsets[edgeId];
  const end = offsets[edgeId + 1];
  const coordCount = end - start;
  if (coordCount < 4) return;

  const vertexCount = coordCount >> 1;

  ctx.save();
  ctx.lineWidth = lineWidth * dpr;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = color;
  if (glow) {
    ctx.shadowBlur = 6 * dpr;
    ctx.shadowColor = color;
  }
  ctx.beginPath();

  const getX = (k: number) => points[reverse ? end - 2 - k * 2 : start + k * 2];
  const getY = (k: number) => points[reverse ? end - 1 - k * 2 : start + k * 2 + 1];

  if (frac >= 0.999) {
    ctx.moveTo(getX(0), getY(0));
    for (let k = 1; k < vertexCount; k++) {
      ctx.lineTo(getX(k), getY(k));
    }
    ctx.stroke();
    ctx.restore();
    return;
  }

  let totalLength = 0;
  for (let k = 0; k < vertexCount - 1; k++) {
    const dx = getX(k + 1) - getX(k);
    const dy = getY(k + 1) - getY(k);
    totalLength += Math.hypot(dx, dy);
  }

  if (totalLength <= 1e-4) {
    ctx.restore();
    return;
  }

  const targetLength = totalLength * frac;
  let accumulated = 0;

  ctx.moveTo(getX(0), getY(0));
  for (let k = 0; k < vertexCount - 1; k++) {
    const x0 = getX(k);
    const y0 = getY(k);
    const x1 = getX(k + 1);
    const y1 = getY(k + 1);
    const segLen = Math.hypot(x1 - x0, y1 - y0);

    if (accumulated + segLen <= targetLength) {
      ctx.lineTo(x1, y1);
      accumulated += segLen;
    } else if (segLen > 1e-6) {
      const t = Math.max(0, Math.min(1, (targetLength - accumulated) / segLen));
      ctx.lineTo(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t);
      break;
    } else {
      break;
    }
  }

  ctx.stroke();
  ctx.restore();
}

/**
 * Draws an expanding ring pulse animation at a settled junction coordinate.
 */
export function drawJunctionPulse(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radiusPx: number,
  alpha: number,
  color: string,
  dpr: number = 1
): void {
  if (alpha <= 0.01 || radiusPx <= 0.5) return;
  const [r, g, b] = (() => {
    const trimmed = color.trim();
    if (trimmed.startsWith('#')) {
      const hex = trimmed.slice(1);
      if (hex.length === 6) {
        return [
          parseInt(hex.slice(0, 2), 16),
          parseInt(hex.slice(2, 4), 16),
          parseInt(hex.slice(4, 6), 16),
        ];
      }
    }
    const m = trimmed.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
    if (m) return [parseInt(m[1], 10), parseInt(m[2], 10), parseInt(m[3], 10)];
    return [245, 158, 11];
  })();

  ctx.save();
  ctx.lineWidth = Math.max(1.2, 1.8 * dpr);
  ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha))})`;
  ctx.beginPath();
  ctx.arc(x * dpr, y * dpr, radiusPx * dpr, 0, Math.PI * 2);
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
