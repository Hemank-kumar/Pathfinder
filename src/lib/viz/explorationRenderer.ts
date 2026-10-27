import { RoadGraph } from '@/lib/data/buildGraph';
import { CanvasThemeColors } from '@/lib/utils/theme';

export interface ProjectedGeometry {
  offsets: Int32Array; // length = edgeCount + 1
  points: Float32Array; // [x0, y0, x1, y1, ...]
}

/**
 * Precomputes screen pixel coordinates for all road edges.
 * Re-calculated only on map pan, zoom, or resize.
 */
export function projectGraphEdges(
  graph: RoadGraph,
  projectFn: (lat: number, lng: number) => { x: number; y: number },
  dpr: number = 1
): ProjectedGeometry {
  const edgeCount = graph.edgeCount;
  const offsets = new Int32Array(edgeCount + 1);

  let totalPoints = 0;
  for (let i = 0; i < edgeCount; i++) {
    const geom = graph.edgeGeometries[i];
    totalPoints += geom ? geom.length : 2;
  }

  const points = new Float32Array(totalPoints * 2);
  let ptIdx = 0;

  for (let i = 0; i < edgeCount; i++) {
    offsets[i] = ptIdx;
    const geom = graph.edgeGeometries[i];
    if (geom && geom.length >= 2) {
      for (let p = 0; p < geom.length; p++) {
        const pt = projectFn(geom[p][0], geom[p][1]);
        points[ptIdx++] = pt.x * dpr;
        points[ptIdx++] = pt.y * dpr;
      }
    } else {
      const u = graph.edgeFrom[i];
      const v = graph.edgeTo[i];
      const pt1 = projectFn(graph.nodeLats[u], graph.nodeLngs[u]);
      const pt2 = projectFn(graph.nodeLats[v], graph.nodeLngs[v]);
      points[ptIdx++] = pt1.x * dpr;
      points[ptIdx++] = pt1.y * dpr;
      points[ptIdx++] = pt2.x * dpr;
      points[ptIdx++] = pt2.y * dpr;
    }
  }
  offsets[edgeCount] = ptIdx;

  return { offsets, points };
}

/**
 * Draws the faint background street network.
 */
export function drawBaseRoadNetwork(
  ctx: CanvasRenderingContext2D,
  graph: RoadGraph,
  projected: ProjectedGeometry,
  roadColor: string,
  dpr: number = 1
): void {
  ctx.save();
  ctx.lineWidth = Math.max(1, 1.2 * dpr);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = roadColor;

  ctx.beginPath();
  const { offsets, points } = projected;
  const edgeCount = graph.edgeCount;

  for (let i = 0; i < edgeCount; i++) {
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
 * Draws a batch of edges with the specified color and line width.
 */
export function drawBatchedEdges(
  ctx: CanvasRenderingContext2D,
  edgeIds: Int32Array | number[],
  startIndex: number,
  endIndex: number,
  projected: ProjectedGeometry,
  color: string,
  lineWidth: number = 2,
  dpr: number = 1
): void {
  if (startIndex >= endIndex || edgeIds.length === 0) return;

  ctx.save();
  ctx.lineWidth = lineWidth * dpr;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = color;

  ctx.beginPath();
  const { offsets, points } = projected;

  for (let i = startIndex; i < endIndex; i++) {
    const edgeId = edgeIds[i];
    if (edgeId < 0 || edgeId >= offsets.length - 1) continue;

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

  // 1. Draw surface underlay outline (6px = 4px core + 2px outline)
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

  // 2. Draw high-contrast final path core (4px)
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

  // Background surface outline
  ctx.beginPath();
  ctx.arc(x * dpr, y * dpr, r + outlineWidth, 0, Math.PI * 2);
  ctx.fillStyle = surfaceColor;
  ctx.fill();

  // Color core
  ctx.beginPath();
  ctx.arc(x * dpr, y * dpr, r, 0, Math.PI * 2);
  ctx.fillStyle = fillColor;
  ctx.fill();

  ctx.restore();
}
