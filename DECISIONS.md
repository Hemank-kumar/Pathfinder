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
11. [ADR-014: Phase 1 Correctness, Nominatim Explicit Search, and Overpass JSON Policy](#adr-014-phase-1-correctness-nominatim-explicit-search-and-overpass-json-policy)
12. [ADR-015: Multi-Component Reverse-CSR Graph, Travel Profiles, and Edge-Based Turn Routing](#adr-015-multi-component-reverse-csr-graph-travel-profiles-and-edge-based-turn-routing)
13. [ADR-016: Web Worker Offloading, Checkpointed Replay, and Versioned IndexedDB Cache](#adr-016-web-worker-offloading-checkpointed-replay-and-versioned-indexeddb-cache)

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

---

### ADR-014: Phase 1 Correctness, Nominatim Explicit Search, and Overpass JSON Policy
- **Status:** Accepted
- **Context:** Audit revealed unsafe epsilon perturbation in grid A*, `Float32Array` precision limits, invalid weight coercion in Dijkstra, duplicate DFS stack/parent mutations, 60 Hz full-canvas redraw/listener churn in `RoadExplorationCanvas` and `RoadCanvasOverlay`, live keystroke autocomplete against public Nominatim, OSM 0.6 editing API usage for bulk road reads, and missing stale-response protection in `useSimStore`.
- **Decision:**
  1. Use exact lexicographic `(f, h, nodeId)` comparison in A* and `(g, nodeId)` in Dijkstra with `Float64Array` cumulative costs, strict input/weight validation, and explicit `diagonalPolicy`.
  2. Fix incremental Canvas rendering using ref-backed cursors and a `gw × gh` offscreen buffer, plus synchronized dual-map viewports.
  3. Switch `SearchBar` to explicit submit search for public Nominatim compliance, serialize upstream geocode calls through a promise queue, and migrate `/api/roads` to configurable Overpass `[out:json]` with bounded LRU caches and request deduplication.
  4. Protect `fetchRoadsForBounds` with monotonic sequence IDs and `AbortController`.
- **Consequences:**
  - Eliminates per-frame listener thrashing and $O(\text{steps})$ grid redraws.
  - Deterministic optimality across grid and graph algorithms and policy-compliant OSM usage.

---

### ADR-015: Multi-Component Reverse-CSR Graph, Travel Profiles, and Edge-Based Turn Routing
- **Status:** Accepted
- **Context:** Discarding non-LCC components hid valid disconnected road networks, discarding OSM IDs prevented turn-restriction resolution and inspection, and a single driving-only forward CSR could not model walking contraflow or turn prohibitions.
- **Decision:**
  1. Preserve all connected components with `componentIds`/`componentSizes` and original `osmNodeIds` in `RoadGraph`.
  2. Add reverse CSR adjacency (`revOffsets`, `revSources`, `revEdgeIds`) alongside forward CSR, enabling `walking` contraflow without duplicating one-way forward edges and preparing bidirectional algorithms.
  3. Store per-edge `edgeHighwayCodes`, access/geometry bitflags (`edgeFlags`), and resolved OSM turn restrictions (`prohibitedTurns`). When turn restrictions exist for non-walking profiles, run edge-state Dijkstra/A* indexed by `edgeId`.
- **Consequences:**
  - Preserves $O(1)$ disconnected-component reachability checks and accurate travel-profile routing.
  - Avoids allocating node-pair string keys during turn-aware search.

---

### ADR-016: Web Worker Offloading, Checkpointed Replay, and Versioned IndexedDB Cache
- **Status:** Accepted
- **Context:** Main-thread graph construction and pathfinding risked UI freezes on dense regions, backward timeline scrubbing required full event replay from index 0, and repeated region visits required re-fetching OSM data.
- **Decision:**
  1. Offload network building and routing to `src/workers/compute.worker.ts` using transferable typed arrays, worker-side graph retention, and immediate `worker.terminate()` + respawn recovery on cancellation.
  2. Add `RecordingLevel` (`none | compact | full`), screen-space edge bounding-box viewport culling, and periodic offscreen canvas snapshots in `ReplayCheckpointManager`.
  3. Add two-tier LRU + IndexedDB `DatasetCacheManager` with versioned keys and bundled offline datasets managed via `/datasets`.
- **Consequences:**
  - Keeps UI responsive during heavy computation and supports offline usage.
  - Enables zero-allocation benchmark execution via `recordingLevel: 'none'`.

---

### ADR-017: Priority A/B Advanced Algorithms and Immutable Scenario Overlay Engine
- **Status:** Accepted
- **Context:** Phase 4 required bidirectional search, bounded suboptimal Weighted A*, loopless $K$-shortest alternative routing, 8-directional grid pruning (JPS), incremental dynamic replanners (LPA* and D* Lite), and a dynamic traffic/closure scenario engine without mutating cached `RoadGraph` typed arrays or fabricating real-time traffic claims.
- **Decision:**
  1. Implement `BidirectionalBFS` and `BidirectionalDijkstra` on grids and `RoadGraph` (using reverse CSR `revOffsets`/`revSources`/`revEdgeIds` + walking contraflow handling and strict stopping condition $\text{top}_F + \text{top}_B \ge \mu$).
  2. Restrict `Jump Point Search` strictly to uniform-cost 8-directional unweighted grids (supporting both `allow_single_corner` and `no_corner_cutting`) and reject invalid 4-dir/weighted inputs loudly rather than silently misbehaving.
  3. Implement `GraphLPAStarSolver` and `GraphDStarLiteSolver` with an indexed `KeyedMinHeap` supporting incremental `applyEdgeUpdates` against dynamic cost deltas without rebuilding from scratch, alongside `GraphYensKShortest` for $K$ loopless paths.
  4. Defer Priority C (ALT / Contraction Hierarchies) until Phase 5 benchmarking identifies whether preprocessed speedups are warranted for our dataset sizes.
  5. Model traffic congestion, road closures, construction zones, and scheduled timeline events inside immutable `ScenarioOverlay` objects flagged `isSimulated: true` (`src/domain/scenario/scenarioEngine.ts`) rather than mutating `RoadGraph`.
- **Consequences:**
  - Cached base `RoadGraph` instances remain strictly immutable across scenario experiments.
  - All simulated delays and closures are explicitly flagged `isSimulated: true` and verified against full Dijkstra recomputation via LPA* and D* Lite.

---

### ADR-018: Phase 5 Fairness-Checked Comparison and Off-Thread Worker Benchmarking
- **Status:** Accepted
- **Context:** Side-by-side comparisons can mislead users when unweighted algorithms (BFS/DFS) are compared with weighted algorithms, or when animation frame speed is conflated with algorithmic execution time. Benchmarking on dense road graphs also blocks the UI thread if run synchronously in React.
- **Decision:**
  1. Enforce automated `validateComparisonFairness` checks in `src/domain/comparison/comparisonEngine.ts` that detect weighted vs unweighted and non-optimal mixes and display explicit objective-mismatch explanations in `/compare`.
  2. Always separate pure computation runtime (`performance.now()` in `runtimeMs`) from visual replay (`playbackIndices` / `eventsPerFrame`) in `/compare`.
  3. Execute multi-pair, multi-repetition, warm-up-calibrated benchmarks inside `src/workers/compute.worker.ts` (`RUN_BENCHMARK`) defaulting to `recordingLevel: 'none'`, while computing median/p95/min/max statistics and exposing real `performance.memory` only where provided by the browser.
- **Consequences:**
  - Benchmarks stay responsive with immediate worker-termination cancellation and reproducible seeded pair selection.
  - CSV and JSON exports capture full environment and experiment metadata without fabricated metrics.

---

### ADR-019: Phase 6 Educational Instrumentation Isolation & Schema-Validated Imports
- **Status:** Accepted
- **Context:** Educational inspection requires snapshots of every heap item, parent pointer, and pseudocode line on every step, which would degrade production pathfinding memory and speed if embedded in `src/lib/algorithms/*`. Additionally, user-supplied Grid Lab and Scenario JSON imports introduce malformed-input and resource-exhaustion risks.
- **Decision:**
  1. Keep high-performance solvers untouched and implement step-by-step trace capture cleanly in a dedicated `src/domain/learn/educationalEngine.ts` capped at bounded interactive grid sizes (`maxFrames = 600`).
  2. Enforce strict runtime validation (`parseAndValidateGridLabJSON` and `parseAndValidateScenarioJSON`) with size limits (`<= 2 MB`), bounded grid dimensions (`5..80`), valid cell/edge ranges, and positive finite weights/multipliers.
- **Consequences:**
  - Zero performance impact on simulator and benchmark hot paths.
  - Safe client-side import/export across `/sandbox` and `/scenarios`.

---

### ADR-020: Phase 7 Bounded Geospatial Matrices & Exact vs Heuristic TSP Guarantees
- **Status:** Accepted
- **Context:** OD matrices ($O(N)$ full-graph Dijkstra passes) and bitmask DP for Travelling Salesman ($O(N^2 2^N)$) grow super-linearly and would freeze the browser or exhaust memory if unconstrained or run synchronously on the main thread.
- **Decision:**
  1. Enforce explicit input caps in `src/domain/analysis/geospatialAnalysis.ts` (`MAX_WAYPOINTS = 12`, `MAX_MATRIX_NODES = 16`, `MAX_EXACT_TSP_STOPS = 10`, `MAX_HEURISTIC_TSP_STOPS = 16`).
  2. Always surface whether a delivery route was solved by **Exact Held-Karp Bitmask DP** (`isExact: true`) or **Heuristic Nearest-Neighbor + 2-Opt** (`isExact: false`).
  3. Execute all Phase 7 analysis workloads inside `compute.worker.ts` (`RUN_ANALYSIS`) with transferable typed arrays where applicable.
- **Consequences:**
  - Exact optimality is preserved for small delivery tours without blocking UI responsiveness, while larger tours use bounded $O(N^2)$ local search transparently.

---

### ADR-021: Turbopack Production Build Default & Dependency Remediation
- **Status:** Accepted
- **Context:** The original codebase forced `--webpack` in `package.json` (`next dev --webpack`, `next build --webpack`), and `npm audit` flagged 11 dependency advisories (2 critical in `cross-spawn` and `vite`, 9 moderate across ESLint/minimatch/semver/Next.js 16.4.1).
- **Decision:**
  1. Remediate all non-breaking advisories (`npm audit fix`) and upgrade `next`/`eslint-config-next` to `16.5.3` (`0 vulnerabilities`).
  2. Test `next build` (Turbopack default) end-to-end with real Chromium Playwright tests verifying module Web Workers (`compute.worker.ts`) and all 14 static/API routes.
  3. Switch `"dev"` and `"build"` in `package.json` to Turbopack default (`next dev` / `next build`), keeping `"build:webpack"` available as a fallback, and gate CI on ESLint, TypeScript, Vitest, Production Build, and Playwright E2E tests (`.github/workflows/ci.yml`).
- **Consequences:**
  - Zero known npm dependency vulnerabilities and ~43% faster production compilation (`8.5s` vs `15.0s` baseline).
  - Continuous verification covers both pure algorithm invariants and headless browser Web Worker execution without hitting external rate-limited OSM servers.

---

### ADR-022: Multi-Layer Caching & Resilience, Elapsed-Time Playback, 3 Exploration Modes, and 5-Layer Canvas
- **Status:** Accepted
- **Context:** Real-world Overpass queries occasionally produced `429 Too Many Requests` after 26s due to querying cooled mirrors sequentially before consulting cache, frame-based animation (`eventsPerFrame` + 100ms clamp) skewed playback timers relative to Auto (8–15s), bidirectional search appeared one-sided under naive frontier-size balancing without candidate-route visibility, and single-canvas redraws cleared static base layers on each frame.
- **Decision:**
  1. Refactor `src/infrastructure/network/overpassService.ts` and `loadBalancer.ts` so server LRU fresh/stale cache and covering-region containment checks precede local/upstream rate-limiting; enforce `10s` per-mirror / `16s` total request budgets, immediate `Retry-After` cooldowns, and exclusion of `open` / rate-limited circuits.
  2. Introduce three explicit **Exploration Modes**: **Mode A (`efficient`)**, **Mode B (`deep`, default)** with candidate bridge route snapshots and optional extended post-optimality sweep (`extendedExplorationPercent`), and **Mode C (`full_network`)** traversing all reachable eligible roads while computing and preserving exact shortest/fastest Start→End routes.
  3. Replace frame-count stepping with foreground-only wall-clock progression (`advancePlaybackByElapsedTime`, `visibilitychange` suspension, presets `10s..120s`, `0.25x..10x`, `Instant`, no 100ms foreground delta clamp loss).
  4. Split `RoadExplorationCanvas` into 5 stacked canvas layers (Static Base Roads w/ profile access tint, Incremental & Checkpointed Settled Edges, Active Frontier & Pulses, Dashed Candidate + Optimal + Yen's K-Shortest Alternative Routes, Start/End Snapping & Pulsing Meeting Points).
- **Consequences:**
  - Repeats or covering requests return immediately from cache without external Overpass pressure.
  - Playback timing remains accurate under variable frame rates, tab switching, and mid-run speed switches.







