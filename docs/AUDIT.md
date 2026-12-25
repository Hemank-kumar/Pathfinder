# Pathfinder 2.0 Repository Audit

Date: 2026-12-25  
Repository: `city-pathfinder` (`Pathfinder`)  
Baseline Commit State: Working tree includes pre-existing uncommitted edits to `README.md`, `package.json`, `package-lock.json`, `src/lib/algorithms/astar.ts`, `src/lib/utils/priorityQueue.ts`, and `tests/algorithms.test.ts`.

---

## 1. Executive Summary

Pathfinder is an interactive Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS v4, Zustand, and Leaflet/Canvas 2D pathfinding simulator. It currently provides:
- A main map simulator (`src/app/page.tsx`) supporting two view modes: a vector **Road Network** mode (CSR road graph built from OpenStreetMap XML) and a **Grid** mode (aspect-ratio-corrected Bresenham rasterization).
- Five grid algorithms (`astar`, `dijkstra`, `bfs`, `dfs`, `greedy`) in `src/lib/algorithms/` and five graph algorithms in `src/lib/algorithms/graphVersions/`.
- A 60×60 interactive grid sandbox (`src/app/sandbox/page.tsx`) and a Section 5 design system showcase (`src/app/design/page.tsx`).
- Server-side API proxies (`/api/geocode` via Nominatim and `/api/roads` via OSM 0.6 Map API with Overpass fallback).
- A passing 52-test Vitest unit/simulation suite (`tests/*.test.ts`).

It **does not yet implement** the Pathfinder 2.0 platform scope: Web Workers and cancellation, persistent IndexedDB caching, road access/turn restrictions, travel profiles, multi-component preservation, replay checkpoints or recording levels, traffic/scenario overlays, advanced algorithms (Bidirectional BFS/Dijkstra, Weighted A*, Yen's K-shortest, JPS, LPA*, D* Lite, ALT, Contraction Hierarchies), formal comparison/benchmarking/learning/dataset workspaces, Playwright E2E tests, or GitHub Actions CI.

---

## 2. Verified Current Architecture

- **Pages (`src/app/`)**:
  - `src/app/page.tsx`: Main simulator shell (`TopBar`, dynamically imported `MapView` with `ssr: false`, `Legend`, `DebugPanel`, `Toast`, `Sidebar`, mobile bottom sheet, `TimelineBar`).
  - `src/app/sandbox/page.tsx`: Standalone 60×60 grid editor and animation page.
  - `src/app/design/page.tsx`: Section 5 design token and primitive verification page.
- **API Routes (`src/app/api/`)**:
  - `src/app/api/geocode/route.ts`: Proxies Nominatim search with a process-local 1-hour `Map` cache and naive 1s delay.
  - `src/app/api/roads/route.ts`: Proxies OSM `/api/0.6/map` with fallback to hardcoded Overpass mirrors, regex XML parsing, and process-local 1-hour `Map` cache.
- **State (`src/store/useSimStore.ts`)**: Single 637-line Zustand store owning viewport, bounding box, raster grid, CSR `RoadGraph`, `SpatialIndex`, waypoints, algorithm settings, comparison state, 60 Hz animation cursors (`playbackIndex`, `currentStep`, `elapsedTimeMs`), theme/palette, and notifications.
- **Algorithms (`src/lib/algorithms/` & `src/lib/algorithms/graphVersions/`)**:
  - Grid algorithms operate on `GridData` (`Uint8Array` cells + optional `Float32Array` weights) and emit `Step[]` objects.
  - Graph algorithms operate on `RoadGraph` CSR typed arrays and emit packed typed arrays via `EventCollector`.
- **Geospatial Data (`src/lib/data/`)**: `geo.ts`, `rasterize.ts`, `snapping.ts`, `buildGraph.ts`, `graphSnapping.ts`. Note: `geo.ts`, `rasterize.ts`, and `snapping.ts` import types from `@/store/useSimStore`.
- **Rendering & Playback (`src/components/`, `src/lib/viz/`)**: `MapView.tsx`, `RoadCanvasOverlay.tsx`, `RoadExplorationCanvas.tsx`, `explorationRenderer.ts`, `drawFinalPath.ts`, `useRoadPlayback.ts`.
- **Build & Tooling**: `next.config.ts` enables `cacheComponents: true` and `partialPrefetching: true`. `package.json` passes `--webpack` to `next dev` and `next build`, although Turbopack build was verified to succeed cleanly and faster (`8.4s` vs `15.0s`).

---

## 3. Feature Inventory

| Feature Area | Repository Location | Verified Status |
|---|---|---|
| Grid A*, Dijkstra, BFS, DFS, Greedy | `src/lib/algorithms/*.ts` | Implemented; validation/precision/duplicate-step bugs in non-A* algos |
| Graph A*, Dijkstra, BFS, DFS, Greedy | `src/lib/algorithms/graphVersions/*.ts` | Implemented; synchronous, missing input/cost validation & tie-breaking |
| CSR Road Graph & Spatial Node Snap | `src/lib/data/buildGraph.ts`, `graphSnapping.ts` | Implemented; drops non-LCC, discards OSM IDs/tags, node-only snapping |
| Rasterized Road Grid & Radial Snap | `src/lib/data/rasterize.ts`, `snapping.ts` | Implemented; drops non-LCC, 8-way vs 4-way CCL mismatch with DebugPanel |
| Record-then-Replay Canvas 2D | `src/lib/viz/*`, `RoadExplorationCanvas.tsx`, `RoadCanvasOverlay.tsx` | Implemented; severe React-effect redraw bugs & unbounded event logs |
| Side-by-side Compare Mode | `MapView.tsx`, `Sidebar.tsx`, `useRoadPlayback.ts` | Partial; maps do not sync pan/zoom, lacks fairness guards/gap stats |
| Grid Sandbox | `src/app/sandbox/page.tsx` | Basic; 60×60 only, no weights, no seeded mazes, no undo/export |
| Geocoding & Road Fetch APIs | `src/app/api/geocode/route.ts`, `src/app/api/roads/route.ts` | Prototype; Nominatim autocomplete policy issue, OSM 0.6 bulk usage, regex XML |
| Web Workers & Cancellation | — | Missing |
| Persistent IndexedDB Cache & Offline | — | Missing |
| Traffic / Dynamic Scenario Overlays | — | Missing |
| Advanced Algorithms (Bi-BFS/Dij, WA*, Yen, JPS, LPA*, D* Lite, ALT, CH) | — | Missing |
| Dedicated Benchmark / Learn / Dataset Workspaces | — | Missing |
| Playwright E2E & GitHub Actions CI | — | Missing |

---

## 4. File-Level Technical Audit

| Severity | File & Location | Issue & Consequence | Proposed Solution |
|---|---|---|---|
| **Critical** | `src/components/RoadExplorationCanvas.tsx:184-218, 249-251` | Leaflet listener `useEffect` and theme `useEffect` depend on `playbackIndex` and `pathRevealProgress`, which change at ~60 Hz. Every animation frame tears down and re-attaches 4 Leaflet listeners, calls `updateCanvasDimensions()` (re-projecting the entire graph), and triggers `fullRedraw()`. Also `lines 285-290` paint frontier edges amber without reverting previous frontier edges to visited color. | Separate map-listener setup from incremental drawing; store canvas cursor in a `useRef`; maintain a frontier ring buffer to repaint aged frontier edges in `visited` color; add viewport culling. |
| **Critical** | `src/components/RoadCanvasOverlay.tsx:108-118, 267` | Re-renders from step `0` to `currentStep` via `ctx.fillRect` on every frame ($O(\text{steps})$ per frame; up to 80k+ rects/frame for DFS). Also triggers React `exhaustive-deps` lint warning on `finalPathProgress` (`line 267`) and has a `status = 'completed'` race (`lines 207, 255`). | Use an offscreen `ImageData` / incremental buffer with periodic checkpoints; decouple frame cursor from Zustand state. |
| **Critical** | `src/app/api/geocode/route.ts:15-36` & `src/components/SearchBar.tsx:33-54` | `SearchBar` queries `/api/geocode` on every keystroke (500ms debounce), violating public Nominatim's prohibition against autocomplete. Rate limiter (`lines 32-36`) has a concurrent-request race condition allowing parallel bursts past 1 req/sec. Cache `Map` is unbounded. | Switch public Nominatim to explicit search (Enter / submit button), serialize requests through a queue/mutex, add query validation, timeout, retry/backoff, and bounded LRU cache. |
| **Critical** | `src/app/api/roads/route.ts:72, 95-124, 150-216` | Uses OSM Editing API (`/api/0.6/map`) as primary source; ignores `OVERPASS_API_URL` env var; parses XML with fragile regexes (`<node>`/`<way>` attribute-order assumptions, backtracking); silent `catch {}`; unbounded cache; no bbox orientation check (`north > south`, `east > west`) or payload size limit. | Use Overpass `[out:json]` via configurable provider interface, validate bbox strictly, enforce rate/size/timeout limits, and add structured error responses. |
| **High** | `src/lib/algorithms/dijkstra.ts:66, 130` | Uses `Float32Array` for `distances` (precision drift on large weighted paths); silently coerces non-positive/NaN weights (`weightMultiplier > 0 ? weightMultiplier : 1.0`) to `1.0`; lacks dimension/finite/integer endpoint validation and deterministic tie-breaking. | Upgrade to `Float64Array`, validate inputs and reject invalid weights, add deterministic node-ID tie-breaking. |
| **High** | `src/lib/algorithms/bfs.ts:12-161` & `index.ts:41-48` | Lacks input validation; ignores `grid.weights`; reports `optimal: true` even when `allowDiagonal: true` (where 1-cost and $\sqrt{2}$-cost edges make hop-minimal BFS non-optimal in Euclidean path length). | Clarify unweighted hop-count semantics in metadata/UI, validate inputs, and document diagonal hop vs metric cost behavior. |
| **High** | `src/lib/algorithms/dfs.ts:109-129` | Pushes duplicate unvisited nodes onto `stack`, overwrites `parentNode[nextIdx]` and `distances[nextIdx]` while already stacked, and emits duplicate `frontier` events (232,570 steps on 200×200 open grid). | Track `inStack` / discovery state properly or record parent on pop/push consistently without overwriting active paths or inflating event logs. |
| **High** | `src/lib/algorithms/astar.ts:92-96, 142-146` | Pre-existing uncommitted fix removed `h * 1e-4` perturbation, switched to `Float64Array`, and added validation. Remaining gaps: tie-breaking omits `h`-score before `nodeId`, and diagonal rule only blocks when *both* orthogonals are walls (allows single-corner cutting). | Use lexicographic `(f, h, nodeId)` comparator; expose explicit `diagonalPolicy` (`no_corner_cutting` vs `allow_corner_squeeze`). |
| **High** | `src/lib/algorithms/graphVersions/graphAStar.ts` & `graphDijkstra.ts` | Missing negative/non-finite edge length & speed validation; no deterministic `(f, h, nodeId)` / `(g, nodeId)` tie-breaking; `EventCollector` (`types.ts:21-80`) grows unboundedly with no recording-mode switch. | Add graph/edge validation, deterministic lexicographic tie-breaking, and `RecordingLevel` (`none` \| `compact` \| `full`). |
| **High** | `src/lib/data/buildGraph.ts:86-92, 172, 230-303` | Discards all non-LCC connected components; discards original OSM node IDs (`osmNodeIds`), way IDs, highway class, access tags, and turn restrictions; routes cars down `footway`/`cycleway` due to lack of travel profiles; falls back to coordinate-key merging if `nodeIds` are absent. | Preserve all connected components with `componentIds` metadata; preserve `osmNodeIds` and edge metadata; add travel profiles (`driving`, `cycling`, `walking`) and edge/turn-state support. |
| **High** | `src/lib/data/graphSnapping.ts:61-132` | Snaps only to intersection nodes (ignoring edge polylines) and uses hardcoded `radius * 100 > bestDist` regardless of `targetCellMeters`. | Support nearest-edge point projection + node snapping and fix ring bound math. |
| **High** | `src/store/useSimStore.ts:215-284, 390-491` & `useRoadPlayback.ts:90-98` | Monolithic store; `fetchRoadsForBounds` has no request ID / abort guard (stale responses overwrite newer selections); heavy graph build, rasterization, and routing run synchronously on main thread; `useRoadPlayback` mutates Zustand state at 60 Hz causing full React tree re-renders. | Split into domain stores; add request IDs + cancellation; move compute to Web Workers; keep high-frequency frame cursors in mutable engine refs. |
| **Medium** | `src/lib/data/geo.ts:1`, `rasterize.ts:1`, `snapping.ts:2` | Domain/data modules import `MapBounds` and `LatLng` from `@/store/useSimStore`, inverting dependency direction. | Move shared geospatial types into `src/domain/` and import downward. |
| **Medium** | `src/components/MapView.tsx:24-26, 216-295` | Dual compare maps (`showDualMaps`) do not synchronize pan/zoom events; default Leaflet marker URLs point to `unpkg.com` CDN. | Synchronize dual `MapContainer` viewports via shared controller; eliminate external CDN dependency for marker assets. |
| **Medium** | `src/components/RoadExplorationCanvas.tsx:351`, `DebugPanel.tsx:161` | Use `backdrop-blur-md` and `shadow-md`, violating the flat Section 5 design system. | Replace with flat `bg-surface border border-line shadow-sm`. |
| **Medium** | `src/components/DebugPanel.tsx:95-100` vs `src/lib/data/rasterize.ts:150-163` | `DebugPanel` computes 4-connected grid components while `rasterize.ts` computes 8-connected components, yielding contradictory component counts. | Align on a single shared component-analysis helper with explicit connectivity mode. |
| **Medium** | `src/lib/utils/priorityQueue.ts:109` | Unused variable `rightChildPriority` (ESLint warning); allocates `{ item, priority }` wrapper object per `push()`. | Clean warning; consider typed-array binary heap for hot numeric loops. |
| **Low** | `package.json`, `vitest.config.ts`, `.gitignore`, `tests/comparisonSim.test.ts` | `package.json` forces `--webpack` even though Turbopack builds 44% faster; `vitest.config.ts` triggers ESM-in-CJS Vite warning; `.gitignore` line `.env*` ignores `.env.example`; `comparisonSim.test.ts` has 2 unused variable warnings. | Audit/switch dev & build scripts after runtime check; fix `.gitignore` (`!.env.example`), Vitest config warning, and test lint warnings. |

---

## 5. Algorithm Correctness Findings

1. **A* Tie-Breaking & Precision**: Grid `astar.ts` previously perturbed priority by `h * 1e-4` (unsafe when path costs differ by less than `h * 1e-4`). Current working tree replaces this with `a.priority !== b.priority ? a.priority - b.priority : a.item - b.item` and `Float64Array` g-scores, but still lacks secondary tie-break by `h` before `nodeId`. Graph `graphAStar.ts` has no deterministic tie-breaking at all.
2. **Invalid Weight & Edge Cost Handling**: Grid `dijkstra.ts` converts `<= 0` or `NaN` weights to `1.0`. Grid `bfs.ts` and `greedy.ts` ignore `weights` completely. Graph `graphAStar.ts` and `graphDijkstra.ts` do not reject negative or non-finite edge lengths/speeds.
3. **DFS Frontier & Parent Bug**: Grid `dfs.ts` overwrites `parentNode[nextIdx]` and `distances[nextIdx]` on re-discovery and pushes duplicates onto the stack, generating 232,570 steps on a 200×200 open grid and risking parent-chain inconsistency.
4. **BFS Optimality Labeling**: `ALGORITHM_METADATA.bfs` marks `optimal: true` unconditionally, even on 8-directional grids (`1` vs `√2` costs) and weighted road graphs (`shortest` meters / `fastest` seconds), where hop-minimal BFS is **not** cost-optimal (observed in baseline: BFS returned `6263.2 m` vs A*/Dijkstra `6261.5 m` on `medium_35x35`).
5. **Diagonal Corner-Cutting Policy**: Grid algorithms disallow diagonal movement only when *both* orthogonal neighbors are walls (`cells[currY*w+nextX] === 1 && cells[nextY*w+currX] === 1`), allowing single-corner squeezing. Needs an explicit policy option and tests.
6. **Graph Topology & Restrictions**: `buildGraph.ts` discards non-LCC components, loses original OSM node IDs, ignores access tags (routing vehicles over footways/cycleways), and lacks turn-restriction support.

---

## 6. Performance Bottlenecks

1. **Main-Thread Blocking**: `buildRoadGraph`, `rasterizeRoadsToGrid`, `new SpatialIndex`, and all grid/graph searches run synchronously on the browser main thread (`useSimStore.ts`, `Sidebar.tsx`).
2. **60 Hz Full-Redraw & Listener Churn (`RoadExplorationCanvas.tsx`)**: Including `playbackIndex` and `pathRevealProgress` in Leaflet listener and theme `useEffect` dependencies forces full canvas re-projection/redraw and 4× listener re-registration on every animation frame.
3. **$O(\text{steps})$ Per-Frame Grid Redraw (`RoadCanvasOverlay.tsx`, `sandbox/page.tsx`)**: Re-iterates `steps[0..currentStep]` calling `fillRect` on every frame instead of incremental `ImageData` / checkpointed offscreen buffers.
4. **60 Hz Zustand Store Mutations (`useRoadPlayback.ts`, `RoadCanvasOverlay.tsx`)**: Triggers React component re-renders across `Sidebar`, `TimelineBar`, and canvas overlays 60 times/sec.
5. **Unbounded Event Allocation**: Grid algorithms allocate `Step` JS objects (`{ type, x, y }`); `EventCollector` doubles typed arrays without a recording-mode bypass (`none` for benchmarks) or cap.
6. **No Viewport Culling or Persistent Cache**: `explorationRenderer.ts` draws all offscreen edges; `api/roads` and client store have no IndexedDB graph cache, forcing repeated network/build work.

---

## 7. Security & Reliability Findings

1. **Nominatim Usage Policy**: Live keystroke autocomplete in `SearchBar.tsx` against public Nominatim violates Nominatim's policy against auto-complete search, and the server-side throttle has a concurrent-request race.
2. **OSM 0.6 API Bulk Usage**: `/api/roads` hits `api.openstreetmap.org/api/0.6/map` (the editing API) by default instead of read-only Overpass / extracts.
3. **Unbounded Server Caches & Missing Resource Guards**: `roadCache` and geocode `cache` grow unboundedly in memory; `/api/roads` lacks `north > south` / `east > west` ordering validation, payload size caps, and per-client rate limiting; `/api/geocode` lacks query length limits and explicit fetch timeouts.
4. **Dependency Vulnerabilities (`npm audit`)**: 11 reported vulnerabilities (2 critical: `cross-spawn` 7.0.0–7.1.0, `vite` 8.3.0–8.3.6; 9 moderate: `next` 16.0.0–16.4.4, `minimatch`, `semver`, `@typescript-eslint/*`, `typescript-eslint`), all flagged `fixAvailable: true`.
5. **Secrets & Environment Config**: `.env.local` exists locally and is excluded by `.gitignore` (`.env*`), though `.gitignore` also accidentally ignores `.env.example`. No secrets are exposed in client code (`NEXT_PUBLIC_` is not set for private keys).
6. **Missing Validation & Error Handling**: Silent `catch {}` in `/api/roads` (`line 122`) and `layout.tsx` inline theme script; no JSON/scenario import validation exists yet because import is not implemented.
