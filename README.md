# Pathfinder 2.0 — Intelligent Routing and Algorithm Simulation Platform

An interactive, modular, production-hardened geospatial routing, algorithm visualization, simulation, and benchmarking platform built with **Next.js 16 (App Router)**, **React 19**, **TypeScript**, **Tailwind CSS v4**, **Zustand**, **Leaflet**, and **Web Workers**.

---

## Core Capabilities

### 1. Real Road-Network Simulator (`/`)
- **Multi-Component Reverse-CSR Graph (`RoadGraph`)**: Preserves original OSM node IDs, connected components (`componentIds`), highway classes, access flags (`driving`, `cycling`, `walking` including pedestrian one-way contraflow), speeds, geometry polylines, and OSM turn restrictions (`prohibitedTurns` via edge-state search).
- **Travel Profiles & Objectives**: Shortest physical distance (`shortest`) and minimum travel time (`fastest`) across Drive, Bike, and Walk modes.
- **Nearest-Edge Snapping & Inspection**: Project clicks to intersections (`snap`) and road polylines (`snapToEdge`) with intersection/edge inspection panels.
- **Checkpointed Canvas 2D Replay Engine**: Viewport-culled edge rendering, zoom-adaptive stroke detail, periodic offscreen checkpoints (`ReplayCheckpointManager`) for fast backward scrubbing, and `none | compact | full` recording levels.
- **Off-Thread Web Worker Compute**: Graph building, rasterization, routing, benchmarking, and spatial analysis execute in `src/workers/compute.worker.ts` with immediate terminate-and-respawn cancellation.
- **Policy-Compliant OSM Integration & Offline Cache**:
  - Explicit-submit Nominatim geocoding (no keystroke autocomplete spam) with serialized `1 req/sec` upstream throttling and bounded LRU caching.
  - Configurable Overpass `[out:json]` extraction with bounding-box validation, host allowlists, way caps, and retry backoff.
  - Two-tier Memory LRU + browser **IndexedDB** (`DatasetCacheManager`) + bundled offline city extracts via `/datasets`.

### 2. Implemented Algorithms
| Domain | Algorithms |
|---|---|
| **Grid Algorithms** | A* (lexicographic `(f, h, id)`), Dijkstra, BFS, DFS, Greedy Best-First, Bidirectional BFS, Bidirectional Dijkstra, Weighted A* (`w = 1.5`), **Jump Point Search (JPS)** (8-dir uniform grids across both corner policies) |
| **Road Graph Algorithms** | A*, Dijkstra (incl. edge-state turn restrictions), BFS, DFS, Greedy Best-First, Bidirectional BFS, Bidirectional Dijkstra, Weighted A*, **Yen's K-Shortest Loopless Paths**, **Lifelong Planning A\* (LPA\*)**, **D\* Lite** |

### 3. Specialized Workspaces
- **Algorithm Comparison Lab (`/compare`)**: Side-by-side synchronized Leaflet panels (`2–4` algorithms on an identical immutable graph), fairness validation warnings for weighted vs unweighted mixes, compute-vs-playback separation, shared and independent timeline scrubbing, exploration heatmaps, and optimality gap calculation.
- **Benchmarking Lab (`/benchmark`)**: Off-thread Web Worker benchmark runner across bundled or scalable synthetic street networks (`12×12`, `30×30`, `50×50`), seeded origin-destination pairs, configurable warm-ups/repetitions, `recordingLevel: 'none'` overhead control, `performance.now()` median/p95 stats, chart visualizations, and downloadable **CSV / JSON** experiment reports.
- **Grid Laboratory (`/sandbox`)**: Custom dimensions (`5×5` to `80×80`), weighted terrain (`2×–10×`), ordered multi-waypoints, 4/8-dir + corner-cutting policies, seeded Random Obstacles / Recursive Division / Randomized Prim's mazes, undo/redo history, heuristic comparisons, and schema-validated JSON import/export.
- **Interactive Learning Mode (`/learn`)**: Editable 12×12 inspection grid with live parent pointers, synchronized pseudocode line highlighting, frontier open-set table, per-node `(g, h, f)` inspection, relaxation explanations, and complexity guides.
- **Dynamic Scenarios Studio (`/scenarios`)**: Immutable `ScenarioOverlay` engine (road closures, reopenings, simulated congestion/construction, scheduled timeline events), deterministic seeds, explicit *Simulated Traffic Only* labeling, validated JSON import/export, and **Full Dijkstra vs LPA\* vs D\* Lite** replanning comparisons.
- **Geospatial Analysis & Optimization (`/analysis`)**: Multi-tier time/distance isochrones, connected-component & highway topology stats, multi-waypoint leg routing, Yen alternative routes with overlap %, bounded OD distance/time matrices ($N \le 16$), and bounded TSP / delivery experiments explicitly distinguishing **Exact Held-Karp DP ($N \le 10$)** from **Heuristic Nearest-Neighbor + 2-Opt ($N \le 16$)**.
- **Dataset Manager (`/datasets`)**: Inspect, load, and delete locally cached IndexedDB road networks or load bundled offline extracts.

---

## Architecture Overview

```text
src/
├── domain/          # Pure TypeScript engines (no React/Zustand/Leaflet/DOM deps)
│   ├── analysis/    # OD matrices, isochrones, network stats, multi-waypoint, TSP
│   ├── benchmark/   # Synthetic networks, seeded multi-pair stats, CSV/JSON export
│   ├── comparison/  # Fairness validation, optimality gap, multi-algo comparison
│   ├── grid/        # Maze generators, Grid Lab JSON validator, heuristic comparisons
│   ├── learn/       # Educational step traces & synchronized pseudocode metadata
│   ├── routing/     # Unified algorithm capability registry
│   └── scenario/    # Immutable ScenarioOverlay, PRNG, replanning diff, JSON schema
├── lib/
│   ├── algorithms/  # Grid & RoadGraph solvers, PriorityQueue, LPA*/D* Lite/KeyedHeap
│   ├── data/        # Geo math, CSR RoadGraph builder, rasterizer, SpatialIndex
│   └── viz/         # Viewport-culled Canvas 2D renderer & playback controller
├── rendering/       # ReplayCheckpointManager for fast backward timeline scrubbing
├── infrastructure/  # Two-tier IndexedDB cache, bundled extracts, typed WorkerClient
├── workers/         # compute.worker.ts (network build, routing, benchmark, analysis)
├── store/           # Zustand state + narrow domain selectors
├── components/      # Section 5 UI kit, TopBar, Sidebar, MapView, Compare/Scenario/Analysis maps
└── app/             # App Router pages + /api/geocode & /api/roads server routes
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/AUDIT.md](docs/AUDIT.md), [docs/ROADMAP.md](docs/ROADMAP.md), [docs/PERFORMANCE_BASELINE.md](docs/PERFORMANCE_BASELINE.md), and [DECISIONS.md](DECISIONS.md).

---

## Getting Started

### Prerequisites
- **Node.js 22+** (verified on `v24.18.0`) and **npm**
- No mandatory paid API keys or database required (`NOMINATIM_USER_AGENT` and `OVERPASS_API_URL` configured cleanly in `.env.example`).

```bash
# 1. Install dependencies from lockfile
npm ci

# 2. Optional: copy environment configuration
cp .env.example .env.local

# 3. Start local development server (Turbopack)
npm run dev
```

### Verification & Testing Scripts
```bash
npm run lint        # ESLint static checks
npm run typecheck   # Strict TypeScript check (tsc --noEmit)
npm test            # Vitest unit & integration suite (18 files, 102 tests)
npm run build       # Production Next.js build (Turbopack)
npm run test:e2e    # Playwright headless Chromium workflows (mocked APIs)
npm run benchmark   # Benchmark engine verification tests
```

---

## Measured Before vs. After Highlights

Benchmarked on reference hardware (`win32`, Intel i3-1115G4 4 logical cores, `Node.js v24.18.0`; see [docs/PERFORMANCE_BASELINE.md](docs/PERFORMANCE_BASELINE.md)):
- **Security Audit**: `11` vulnerabilities (2 critical) in Phase 0 $\rightarrow$ **`0` vulnerabilities** across all packages in Phase 8.
- **Build Speed**: `--webpack` compile `15.0s` $\rightarrow$ Turbopack compile **`8.5s`** (**-43%**), with Web Workers verified end-to-end in Chromium Playwright tests.
- **200×200 Grid DFS Memory/Speed**: `232,570` recorded steps (`8.635 ms`) $\rightarrow$ **`79,306` steps (`4.128 ms`)** (**-65.9% allocations**, `2.09×` faster).
- **200×200 Optimal Grid Search (JPS vs A\*)**: A\* visited `11,113` cells (`6.176 ms`) vs JPS **`6` jump points (`0.832 ms`)** (**7.4× speedup**, exact same optimal cost `305.061`).
- **70×70 RoadGraph (Weighted A\* $w=1.5$ vs A\*)**: A\* `4,831` nodes (`4.388 ms`) vs Weighted A\* **`140` nodes (`0.357 ms`, `0.329 ms` with `recordingLevel: 'none'`)** (**12.3× speedup** within `+0.01%` distance).

---

## Known Limitations & Scope
- **Priority C Routing (ALT Landmarks / Contraction Hierarchies)**: Deferred beyond Phase 8; current sub-5ms queries on regional road extracts (~5,000 nodes) do not yet require preprocessing tables in IndexedDB.
- **Public OSM Rate Limits**: Live search and road extraction depend on public Nominatim and Overpass availability; offline **Bundled Extracts** and locally cached **IndexedDB** regions work without network access.
- **Simulated Scenarios**: Dynamic congestion, lane closures, and delays in `/scenarios` and `/compare` are deterministic synthetic overlays (`isSimulated: true`) for algorithmic experimentation, never live traffic telemetry.

---

## How Street-Level Exploration Works
- The main simulator (`/`) runs exclusively on OpenStreetMap vector road graphs (`road_network`), separate from the raster **Grid Laboratory** at `/sandbox`.
- During playback, active open-set frontier roads are painted progressively along each street's polyline geometry with a glowing frontier trail and expanding junction pulses (`Exploration feed` surfaces live street names, OSM highway classes, and percentage of the graph covered).
- **Full Network Sweep** (`full_bfs` / `full_dfs`) explores every reachable street outward from Start across the connected component, automatically switching huge graphs (`>25k` edges) to `compact` recording for responsive playback.

## How the Custom-Box Workflow Works
1. **Load road network**: Press **`B`** or click **Draw custom rectangle** to drag a bounding box (or click two opposite corners; press **`Esc`** to cancel), or click **Use map view (~1.2 km²)** / **Explore this box**. Loading progress reports stage transitions (`Querying Overpass…` → `Building graph…` → `Caching extract…` → `Ready`).
2. **Run search (auto-run & snapping)**: If valid Start and Destination pins already sit inside the newly loaded box, exploration starts automatically. If placed pins fall outside the box, use the one-click **Snap endpoints into box** action (or press **`R`** to run and auto-fit the corridor). The last loaded box key is persisted locally so reopening `/` restores cached graphs without re-fetching Overpass.

## Exploration Direction

Pathfinder 2.0 supports three explicit exploration directions on `RoadGraph`:
- **Forward (`Start → End`, default)**: Standard search outward along outgoing adjacency (`offsets`) from Start toward Destination.
- **Reverse (`End → Start`)**: Originates at Destination and expands backwards along **incoming** edges (`revOffsets` / `revSources` / `revEdgeIds`, plus pedestrian contraflow where permitted), enforcing forward turn restrictions (`prohibitedTurns.get(prevEdge)?.has(currEdge)`) so one-way streets are never violated in reverse, and reconstructing routes strictly `Start → End`.
- **Bidirectional (`Start ⇄ End`)**: Runs dual-origin search with distinct frontier colors (amber for forward `→`, magenta for reverse `←`, cyan meeting highlight) and strict optimality stopping conditions:
  - **Dijkstra / BFS**: `min_g_forward + min_g_reverse >= best_path_cost`
  - **A\***: `min(min_f_forward, min_f_reverse) >= best_path_cost`

| Algorithm | Forward | Reverse | Bidirectional |
|---|---|---|---|
| **A\*** | Supported | Supported | Supported (Bi-A\*) |
| **Dijkstra** | Supported | Supported | Supported (Bi-Dijkstra) |
| **BFS** | Supported | Supported | Supported (Bi-BFS, unweighted) |
| **Greedy Best-First / Weighted A\*** | Supported | Supported | Gated (unsupported bidirectionally) |
| **DFS / Yen's K-SP / LPA\* / D\* Lite** | Supported | Supported | Gated (single-direction) |
| **Full Network Sweep (`full_bfs` / `full_dfs`)** | Supported | Gated | Gated |

---

## Exploration Modes (Mode A / Mode B / Mode C)

- **Mode A — Efficient Search**: Halts immediately once the exact mathematical stopping condition holds (e.g., $\mu \le \text{top}_F + \text{top}_B$ for Bidirectional Dijkstra).
- **Mode B — Deep Exploration (Default)**: Balances educational exploration, records candidate bridge routes (`candidateRoutes`) and frontier intersections (`meetingEvents`), proves optimality rigorously, and supports an optional post-optimality extended sweep (`0–50%`).
- **Mode C — Full Network Exploration**: Traverses every reachable eligible street in the region under the active travel profile (`driving` / `cycling` / `walking`), displays reachable coverage %, and preserves/reveals the exact optimal Start→End route.

## Playback & Architecture Notes

- **Elapsed-Time Animation**: Playback uses foreground-only wall-clock progression (`src/lib/viz/playbackTiming.ts` + `useRoadPlayback.ts`) so `10s`, `30s`, `60s`, `120s`, Custom, and Auto (`8–15s`) modes finish reliably regardless of display refresh rate, pausing automatically when backgrounded (`visibilitychange`).
- **5-Layer Vector Canvas**: `RoadExplorationCanvas.tsx` separates Static Base Roads (cached across pan/zoom/theme/profile), Incrementally Painted & Checkpointed Settled Edges, Active Frontier / Pulses, Candidate / Optimal / K-Shortest Alternative Routes, and Snapping / Meeting Markers.
- **Overpass Resilience & Caching**: `/api/roads` checks normalized server LRU cache and IndexedDB covering regions prior to rate-limited upstream dispatch, enforces `Retry-After` circuit cooldowns, and surfaces clear retry countdowns and offline fallback options.

---

## License & Attribution
Map tiles, geocoding results, and road vector data courtesy of **© OpenStreetMap contributors** (ODbL).
