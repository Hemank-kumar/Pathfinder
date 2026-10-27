# Architecture & Technical Decision Log (ADR)

This document tracks all key technical, architectural, and design decisions made throughout the development of the **City Pathfinding Simulator**.

---

## Decision Index

1. [ADR-001: Pure Framework-Free Algorithm Layer](#adr-001-pure-framework-free-algorithm-layer)
2. [ADR-002: Record-Then-Replay Pattern for Algorithm Visualizations](#adr-002-record-then-replay-pattern-for-algorithm-visualizations)
3. [ADR-003: Flat Typed Arrays for Grid Graph Traversal](#adr-003-flat-typed-arrays-for-grid-graph-traversal)
4. [ADR-004: Strict Section 5 Design System & Zero Arbitrary Styling](#adr-004-strict-section-5-design-system--zero-arbitrary-styling)
5. [ADR-005: Leaflet Integration with Dynamic SSR Bypassing](#adr-005-leaflet-integration-with-dynamic-ssr-bypassing)
6. [ADR-006: Server-Side Nominatim Geocoding Proxy with Debounce & Cache](#adr-006-server-side-nominatim-geocoding-proxy-with-debounce--cache)
7. [ADR-007: Binary Min-Heap Priority Queue for O(log N) Frontier Operations](#adr-007-binary-min-heap-priority-queue-for-olog-n-frontier-operations)
8. [ADR-008: Admissible Heuristic Selection & Tie-Breaking for A* Search](#adr-008-admissible-heuristic-selection--tie-breaking-for-a-search)
9. [ADR-009: Octile Distance Formulation for 8-Directional Diagonal Grids](#adr-009-octile-distance-formulation-for-8-directional-diagonal-grids)
10. [ADR-010: Zero-Mandatory-Key Strategy with OpenStreetMap & Extensible Env Architecture](#adr-010-zero-mandatory-key-strategy-with-openstreetmap--extensible-env-architecture)

---

### ADR-001: Pure Framework-Free Algorithm Layer
- **Status:** Accepted
- **Context:** Pathfinding algorithms need to execute in diverse contexts: standard synchronous browser executions, Vitest unit tests, and Web Workers (Phase 6) without DOM, React, or browser window dependencies.
- **Decision:** Keep all algorithms (`lib/algorithms/`) and utilities (`lib/utils/`) strictly pure TypeScript functions. They receive typed data (`GridData`, `Point`, `AlgorithmOptions`) and return a pure `AlgorithmResult` object.
- **Consequences:**
  - Fast, headless testability in Vitest without jsdom overhead.
  - Zero friction when offloading to Web Workers via transferable typed arrays.

---

### ADR-002: Record-Then-Replay Pattern for Algorithm Visualizations
- **Status:** Accepted
- **Context:** Running algorithm logic step-by-step asynchronously using `setTimeout` or generator yields during execution leads to thread stutter, memory leaks, inconsistent speeds, and inability to scrub or step backward.
- **Decision:** Algorithms run to completion immediately and record an immutable ordered log of `Step` events (`frontier`, `visit`, `path`). The animation engine replays these steps via `requestAnimationFrame` at a user-configured speed (1 to 2,000 steps/frame).
- **Consequences:**
  - Native support for play, pause, step forward, step backward, reset, and instant scrub bar jumps.
  - Clean separation between pathfinding computation and canvas rendering.

---

### ADR-003: Flat Typed Arrays for Grid Graph Traversal
- **Status:** Accepted
- **Context:** Grids up to 300x300 contain 90,000 cells. Using JavaScript `Map<string, Node>`, `Set<string>`, or object allocations creates massive garbage collection pressure and slows execution.
- **Decision:** Use 1D typed arrays (`Float32Array` for cumulative distances/g-scores, `Int32Array` for parent node indices, `Uint8Array` for cell state: $0$ = walkable, $1$ = wall). Node coordinates $(x, y)$ map to index `y * width + x`.
- **Consequences:**
  - Microsecond execution times even on 100,000-cell grids.
  - Minimal memory footprint and GC pauses.

---

### ADR-004: Strict Section 5 Design System & Zero Arbitrary Styling
- **Status:** Accepted
- **Context:** Productivity and mapping tools require a calm, neutral interface where data and map animations stand out without visual distraction or arbitrary styling chaos.
- **Decision:** Implement strict design tokens as CSS variables in `globals.css` mapped into Tailwind v4 `@theme inline`. Prohibit arbitrary Tailwind values (`bg-[#...]`) or one-off styles. Expressive color tokens (`--viz-*`) are confined exclusively to canvas rendering and legend swatches.
- **Consequences:**
  - Cohesive light and dark theme adaptation.
  - Seamless color-blind palette toggle (`data-palette="cb"`).

---

### ADR-005: Leaflet Integration with Dynamic SSR Bypassing
- **Status:** Accepted
- **Context:** Leaflet attaches to `window` and `navigator` during module evaluation, which throws fatal errors during Next.js server-side rendering (SSR).
- **Decision:** Load `MapView` exclusively using `next/dynamic` with `ssr: false`, displaying a minimal fallback skeleton matching the design system until hydration completes. Override default Leaflet controls to match design tokens.
- **Consequences:**
  - Clean server compilation with zero hydration mismatch warnings.

---

### ADR-006: Server-Side Nominatim Geocoding Proxy with Debounce & Cache
- **Status:** Accepted
- **Context:** Nominatim enforces a strict usage policy: maximum 1 request per second and mandatory identification headers. Direct client-side requests risk HTTP 429 IP bans.
- **Decision:** Route all geocoding queries through Next.js route `/api/geocode`. Apply 500ms client debouncing, server-side in-memory caching (1-hour TTL), rate throttling (1 req/sec interval), and custom User-Agent headers.
- **Consequences:**
  - Safe, polite OpenStreetMap API consumption without risk of user IP throttling.

---

### ADR-007: Binary Min-Heap Priority Queue for O(log N) Frontier Operations
- **Status:** Accepted
- **Context:** Both Dijkstra and A* require continuous insertion and extraction of the minimum priority node from the frontier. Array sorting ($O(N \log N)$) or linear scanning ($O(N)$) causes severe frame drops on large grids.
- **Decision:** Implement a dedicated zero-dependency binary min-heap (`PriorityQueue<T>`) supporting $O(\log N)$ `push` and `pop`, and $O(1)$ `peek`.
- **Consequences:**
  - Fast execution (sub-15ms runs on 60x60 to 100x100 grids).
  - Clean TypeScript implementation verified with random permutation stress tests in Vitest.

---

### ADR-008: Admissible Heuristic Selection & Tie-Breaking for A* Search
- **Status:** Accepted
- **Context:** Standard A* on grids can produce wide diamond-shaped exploration bands when multiple paths have equal $f$-costs, and can overestimate distance (breaking admissibility) if Manhattan distance is used with diagonal movement.
- **Decision:** Enforce admissible heuristic matching: Manhattan for 4-directional grids, Octile/Euclidean for 8-directional grids. Apply a tiny tie-breaking factor favoring lower $h$ values: $\text{priority} = f + h \times 10^{-4}$.
- **Consequences:**
  - Guaranteed shortest-path optimality.
  - A* explores significantly fewer nodes along a narrow beam toward the goal compared to uniform Dijkstra.

---

### ADR-009: Octile Distance Formulation for 8-Directional Diagonal Grids
- **Status:** Accepted
- **Context:** For 8-directional grids where orthogonal moves cost $1.0$ and diagonal moves cost $\sqrt{2}$, Chebyshev distance underestimates diagonal costs while Manhattan distance overestimates them (inadmissible).
- **Decision:** Use Octile distance: $\max(dx, dy) + (\sqrt{2} - 1) \min(dx, dy)$, which precisely models the optimal combination of diagonal and straight moves.
- **Consequences:**
  - Exact admissible heuristic matching the true metric space of 8-connected grid movement.

---

### ADR-010: Zero-Mandatory-Key Strategy with OpenStreetMap & Extensible Env Architecture
- **Status:** Accepted
- **Context:** Developers and evaluators should be able to clone and run the application instantly without registering credit cards or managing mandatory proprietary API keys, while still allowing custom mirrors and third-party commercial geocoding providers if desired.
- **Decision:** Leverage free, open community APIs from OpenStreetMap (Nominatim for city geocoding, Overpass API for road networks, OSM for map tiles) which require **no API key**. Provide `.env.example` and `.env.local` to allow optional configuration of Overpass mirrors or third-party providers (LocationIQ, Mapbox, Geoapify).
- **Consequences:**
  - Zero barrier to entry: `git clone && npm install && npm run dev` works out of the box.
  - No secret key exposure risks in client-side bundles.

---

### ADR-011: Migration from Carto Basemaps to Standard OpenStreetMap Tiles
- **Status:** Accepted
- **Context:** Carto (`basemaps.cartocdn.com`) updated their public tile serving policy, stamping all unauthenticated map requests with a repeated `"API KEY REQUIRED carto.com/basemaps/apikey"` watermark.
- **Decision:** Switch the default map tile provider in `MapView.tsx` to standard OpenStreetMap tiles (`https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png`). Achieve dark mode theming via the CSS tile filter in `globals.css` (`invert(100%) hue-rotate(180deg) brightness(95%) contrast(90%)`).
- **Consequences:**
  - Completely eliminates the Carto "API KEY REQUIRED" watermark.
  - Requires 0 keys, 0 accounts, and 0 external configuration.

---

### ADR-012: Aspect-Ratio Corrected Road Rasterization & Radial Snapping
- **Status:** Accepted
- **Context:** To visualize search algorithms on real street maps, vector road networks fetched from OpenStreetMap must be projected onto a discrete 2D grid matrix where road cells are walkable (`0`) and non-road regions are obstacles (`1`). Direct latitude/longitude mapping produces non-square cells (stretching east-west depending on latitude). Off-road clicks must snap reliably to real walkable streets.
- **Decision:**
  1. Fetch road vector geometries via a resilient server route (`/api/roads`) utilizing the official OpenStreetMap 0.6 Map API with in-memory caching.
  2. Scale longitude by $\cos(\text{midLat})$ to enforce equal meter-per-cell dimensions across both axes.
  3. Rasterize road polylines using Bresenham's line algorithm with configurable road thickness (1-2 cells) to prevent diagonal connectivity gaps.
  4. Implement radial concentric BFS search (`snapToNearestRoad`) to snap arbitrary user clicks on buildings or fields to the nearest navigable road cell.
- **Consequences:**
  - True metric distance representation across any geographic latitude.
  - Algorithms explore exclusively along valid city streets.
  - Waypoints snap cleanly with zero manual alignment needed from the user.

---

### ADR-013: Road-Network Exploration Visualization on Vector Graphs
- **Status:** Accepted
- **Context:** While rasterized grid search demonstrates 2D space exploration, visualizing pathfinding on real road graphs (intersections = nodes, curved road segments = edges) requires a topological CSR graph model with one-by-one edge exploration, age-based frontier fading, and admissible time/distance heuristics.
- **Decision:**
  1. Build a topological road graph in `lib/data/buildGraph.ts` with CSR (Compressed Sparse Row) adjacency arrays (`offsets: Int32Array`, `targets: Int32Array`, `lengths: Float32Array`, `speeds: Float32Array`) and intermediate curved road geometry. Keep only the largest connected component (LCC).
  2. Implement graph versions of Dijkstra, A*, Greedy Best-First, BFS, and DFS in `lib/algorithms/graphVersions/` recording search events into packed parallel typed arrays (`GraphRun`).
  3. Precompute projected screen coordinates per edge and render incrementally on a 2D HTML canvas overlay (`RoadExplorationCanvas.tsx`, `explorationRenderer.ts`) at 60 fps with frontier ring buffer highlight and animated path reveal.
  4. Implement spatial index snapping with $\le 150\text{m}$ threshold and toast alerts, dual synchronized maps for comparison mode, and mode switching between Grid and Road Network.
- **Consequences:**
  - High performance with zero garbage collection pressure during live animations.
  - Distinct algorithm exploration patterns (omnidirectional Dijkstra wave, destination-directed A*, narrow Greedy, wandering DFS).
  - Accurate distance and travel time calculation based on OSM highway speed tags and Haversine metric lengths.



