# Pathfinder 2.0 Implementation Roadmap

Date: 2026-12-25

---

## Phase 0: Repository Audit and Baseline Measurement — **Completed**
- Audited every file across `src/`, `tests/`, config, and docs.
- Installed clean dependencies via `npm ci`; verified `vitest` (52/52 passing), `tsc --noEmit` (0 errors), `eslint` (0 errors, 4 warnings), `next build --webpack` (15.0s), and Turbopack `next build` (8.4s).
- Established reproducible computational baseline in `docs/PERFORMANCE_BASELINE.md`.

## Phase 1: Correctness Fixes, Documentation Reconciliation & Critical Bug Fixes — **Completed**
- Fixed grid `dijkstra.ts`, `bfs.ts`, `dfs.ts`, `greedy.ts`, and `astar.ts` validation, `Float64Array` precision, invalid weight rejection, sub-unit weight heuristic scaling, lexicographic `(f, h, nodeId)` tie-breaking, explicit `diagonalPolicy`, and DFS duplicate stack/parent bugs.
- Fixed graph `graphAStar.ts`, `graphDijkstra.ts`, `graphBFS.ts`, `graphDFS.ts`, `graphGreedy.ts` edge length/speed validation, deterministic tie-breaking, and DFS duplicate stack bloat.
- Fixed `RoadExplorationCanvas.tsx` 60 Hz listener-rebind / full-redraw bug and frontier color decay; fixed `RoadCanvasOverlay.tsx` $O(\text{steps})$ per-frame redraw using an offscreen `gw × gh` buffer and fixed its lint warning/completion race.
- Switched `SearchBar.tsx` to explicit submit search for public Nominatim compliance, serialized `/api/geocode` rate throttling, migrated `/api/roads` to configurable Overpass `[out:json]` with strict bbox validation, deduplication, and bounded LRU caches.
- Added sequence-ID + `AbortController` stale-response protection in `useSimStore.ts` and synchronized dual compare map viewports in `MapView.tsx`.
- Fixed `.gitignore` (`!.env.example`) and resolved all ESLint warnings.

## Phase 2: Modular Architecture & Graph-Engine Improvements — **Completed**
- Extracted pure domain types (`src/domain/types.ts`) and unified algorithm registry + capability metadata (`src/domain/routing/registry.ts`), eliminating upward imports from `src/lib/data` into Zustand.
- Upgraded `RoadGraph` (`src/lib/data/buildGraph.ts`) to preserve all connected components (`componentIds`, `componentSizes`, `areNodesReachableUndirected`), original `osmNodeIds`, way IDs, highway codes, access/geometry bitflags, flat packed geometry arrays, and reverse CSR adjacency.
- Implemented `driving`, `cycling`, and `walking` travel profiles (including walking contraflow via reverse CSR) and edge-based turn-restriction routing (`prohibitedTurns`) in `graphAStar` and `graphDijkstra`.
- Upgraded `/api/roads` to parse Overpass `restriction` relations and `access`/`motor_vehicle`/`bicycle`/`foot` tags; updated `rasterize.ts` to preserve all connected road components.
- Upgraded `SpatialIndex` (`src/lib/data/graphSnapping.ts`) with nearest-edge polyline projection (`snapToEdge`) and `inspectNode`/`inspectEdge` helpers, plus narrow domain selectors (`src/store/selectors.ts`), `JobLifecycleState`, travel profile selector, and network inspector UI in `Sidebar.tsx`.

## Phase 3: Web Workers, Rendering Optimization & Persistent Caching — **Completed**
- Implemented strongly typed Web Worker protocol (`src/infrastructure/workers/protocol.ts`), compute worker (`src/workers/compute.worker.ts`), and `ComputeWorkerClient` (`src/infrastructure/workers/workerClient.ts`) with transferable `ArrayBuffer`s, worker-side graph retention, progress reporting, immediate worker-termination cancellation + respawn recovery, and synchronous Node/SSR fallback.
- Added `RecordingLevel` (`'none' | 'compact' | 'full'`) across `EventCollector` and grid/graph algorithms with bounded event caps (`MAX_COMPACT_EVENTS`, `MAX_FULL_EVENTS`).
- Added viewport-culled edge rendering (`edgeBBoxes` in `explorationRenderer.ts`), zoom-dependent detail, and bounded `ReplayCheckpointManager` (`src/rendering/replay/checkpointManager.ts`) for fast backward seeking in `RoadExplorationCanvas.tsx`.
- Built two-tier `DatasetCacheManager` (`src/infrastructure/cache/datasetCache.ts`) combining bounded memory LRU and versioned IndexedDB (`pathfinder_v2_cache`) with byte/entry limits, TTL expiration, and cache keys encoding bounds, provider, graph builder version, and profile.
- Added bundled offline extracts (`src/infrastructure/datasets/bundledDatasets.ts`) and `/datasets` Dataset Manager page (`src/app/datasets/page.tsx`) integrated with `useSimStore` and `Sidebar`.

## Phase 4: Advanced Algorithms & Dynamic Routing — **Completed**
- **Priority A (Completed)**: Bidirectional BFS, Bidirectional Dijkstra, Weighted A* (`w = 1.5` default), and Yen's K-shortest loopless paths (`k = 3` default with `alternativePaths`).
- **Priority B (Completed)**: Jump Point Search (strictly validated uniform-cost 8-directional grids across both diagonal policies), Lifelong Planning A* (`GraphLPAStarSolver`), and D* Lite (`GraphDStarLiteSolver` with keyed `k1, k2` priority queue).
- **Priority C (Deferred to Post-Profiling)**: ALT landmark routing and Contraction Hierarchies deferred until Phase 5 Benchmarking Lab profiles target datasets cleanly.
- Implemented immutable `ScenarioOverlay` engine (`src/domain/scenario/scenarioEngine.ts`) supporting closures, reopenings, simulated congestion, construction zones, speed/cost multipliers, scheduled chronological events, deterministic seeds (`mulberry32`), explicit `isSimulated: true` attribution, and `compareFullVsIncrementalReplanning` (full Dijkstra vs LPA* vs D* Lite).
- Updated unified registry (`src/domain/routing/registry.ts`), grid/graph dispatchers, Zustand store, main simulator controls, and Sandbox UI.

## Phase 5: Comparison & Benchmarking Laboratories — **Completed**
- Created pure TypeScript comparison engine (`src/domain/comparison/comparisonEngine.ts`) enforcing fairness validation (highlighting weighted vs unweighted objective mismatches), computing true optimality gaps against optimal Dijkstra baselines, estimating peak frontier sizes from full event traces, and separating pure compute latency from animation playback.
- Built `/compare` workspace (`src/app/compare/page.tsx`) and synchronized multi-map Canvas/Leaflet component (`src/components/CompareMapCanvas.tsx`) supporting 2–4 algorithms simultaneously, shared and independent scrubbing, step/speed controls, exploration heatmaps, and simulated traffic toggles.
- Created pure TypeScript benchmarking suite (`src/domain/benchmark/benchmarkEngine.ts`) with synthetic scalable road networks, bundled/active dataset resolution, warm-up passes, repetitions, `performance.now()` median/p95/min/max timing, non-fabricated memory reporting, and CSV/JSON exporters.
- Added `RUN_BENCHMARK` support to `ComputeWorkerClient` and `compute.worker.ts`, and built `/benchmark` dashboard (`src/app/benchmark/page.tsx`) + TopBar navigation + `"typecheck"` script in `package.json`.

## Phase 6: Grid Lab, Learning Mode & Scenario Management — **Completed**
- Upgraded `/sandbox` into full Grid Laboratory (`src/domain/grid/gridLab.ts`, `src/app/sandbox/page.tsx`): custom dimensions (`5×5` up to `80×80`), 4/8-directional toggle, diagonal corner-cutting policy, weighted terrain (`2×–10×`), multiple ordered waypoints, seeded Random/Recursive Division/Randomized Prim's mazes, undo/redo history, validated JSON import/export, and inline heuristic comparison.
- Built `/learn` interactive learning mode (`src/domain/learn/educationalEngine.ts`, `src/app/learn/page.tsx`) with live 12×12 editable inspection grid, parent pointer arrows, synchronized pseudocode line highlighting, live frontier queue table, edge relaxation explanations, and complexity/limitation reference cards.
- Built `/scenarios` workspace (`src/app/scenarios/page.tsx`, `src/components/ScenarioMapCanvas.tsx`, `src/domain/scenario/scenarioSerializer.ts`) supporting interactive click-to-close/congest/construction editing, seeded scenario generation, scheduled event timeline scrubbing (`applyScheduledEventsUpToTime`), Full Dijkstra vs LPA* vs D* Lite replanning comparison, validated JSON import/export, and explicit simulated-traffic labeling.

## Phase 7: Advanced Geospatial Analysis & Route Optimization — **Completed**
- Created pure TypeScript geospatial analytics module (`src/domain/analysis/geospatialAnalysis.ts`):
  - `computeNetworkStatistics` (components, LCC coverage, highway classification breakdown, one-way/turn/bridge/tunnel counts).
  - `computeMultiWaypointRoute` & `computeAlternativeRoutes` (Yen's K-shortest alternatives with % edge overlap).
  - `computeDistanceTimeMatrix` (bounded $N \le 16$ multi-target OD matrix) & `computeReachabilityIsochrones` (time/distance bucket bands + coverage %).
  - `solveTSPExperiment` with strict complexity bounds: Exact Held-Karp bitmask DP ($N \le 10$) and Heuristic Nearest-Neighbor + 2-Opt ($N \le 16$), explicitly flagged `isExact`.
- Offloaded all 5 analyses into `compute.worker.ts` (`RUN_ANALYSIS`) and built interactive `/analysis` workspace (`src/app/analysis/page.tsx`, `src/components/AnalysisMapCanvas.tsx`) + `TopBar` navigation.

## Phase 8: Security Hardening, Automated Testing, Accessibility & CI/CD — **Completed**
- Remediated all npm audit advisories (`npm audit`: **0 vulnerabilities** across 399 packages via safe audit fixes + `next@16.5.3` upgrade), verified `.env.example` secret hygiene, and expanded API/input security tests (`tests/phase8Regression.test.ts`).
- Added property-based A*-vs-Dijkstra randomized cross-checks (`tests/phase8Regression.test.ts`), configured Playwright (`playwright.config.ts`) and critical browser E2E tests (`e2e/criticalWorkflows.spec.ts`) with mocked OpenStreetMap/Nominatim endpoints.
- Verified Next.js 16.5.3 Turbopack build + Chromium Web Worker compatibility (`next build` compile in `8.5s` vs Webpack `15.0s`, passing all 5 E2E tests in `8.0s`), updated `package.json` scripts (`dev`, `build`, `build:webpack`, `typecheck`, `test:e2e`, `benchmark`), created `.github/workflows/ci.yml`, updated `README.md`, and recorded Phase 8 before/after metrics in `docs/PERFORMANCE_BASELINE.md`.
