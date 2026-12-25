# Pathfinder 2.0 — Intelligent Routing and Algorithm Simulation Platform

An interactive, modular geospatial routing, street-level algorithm visualization, dynamic traffic simulation, and benchmarking platform built with **Next.js 16 (App Router + Turbopack)**, **React 19**, **TypeScript**, **Tailwind CSS v4**, **Zustand**, **Leaflet**, and **Web Workers**.

---

## Key Features

### 1. Street-Level Road Network Simulator (`/`)
- **Reverse-CSR Geospatial Graph (`RoadGraph`)**: Preserves original OpenStreetMap node IDs, connected components (`componentIds`), highway classes, speed limits, surface geometry polylines, travel-profile access flags (`driving`, `cycling`, `walking` including pedestrian contraflow on residential/living/footway links), and OSM turn restrictions (`prohibitedTurns` solved via turn-aware edge-state search).
- **Real Street Visualization (No Grid Overlay on `/`)**: Vector road polylines render across **5 stacked Canvas 2D layers**:
  1. **Base Road Network** — cached across frames; distinguishes profile-accessible roads from restricted/inaccessible roads in dark muted gray.
  2. **Settled Exploration** — incrementally painted and periodically checkpointed (`ReplayCheckpointManager`) so backward timeline scrubbing is instant without redrawing the full history (`exploredOpacity` slider).
  3. **Active Frontier & Pulses** — progressive polyline painting along edges (`drawPartialProjectedEdge`), expanding intersection pulses, and distinct compact vs. full recording highlights.
  4. **Routes Layer** — amber dashed **Candidate Routes**, bright green **Optimal Route**, and color-coded **Alternative Routes** (`Alt 1`–`Alt 9`) with interactive selection/isolation.
  5. **Markers & Topology Layer** — Start/End markers, dashed **snapping offset lines** showing click-to-intersection projection, and pulsing white **frontier meeting points**.
- **Elapsed-Time Wall-Clock Playback**: Drives animations strictly from active foreground elapsed milliseconds (`advancePlaybackByElapsedTime`), suspending automatically when backgrounded (`visibilitychange`) without 100ms delta clamping loss. Includes presets (**Quick 10s**, **Normal 30s**, **Detailed 60s**, **Deep 120s**, **Custom**, **Auto 8–15s / Unrestricted**), speed multipliers (**`0.25x`–`10x`** & **`Instant`**), and **`Skip to result`**.
- **Turn-by-Turn Instructions & Export**: Generates street-named maneuver directions (`generateTurnByTurnInstructions`) from geometry bearings at shared intersections, and exports run metrics and alternatives as **JSON** and **CSV**.
- **Off-Thread Web Worker Compute**: Network construction, rasterization, routing, Yen's K-shortest paths, benchmarking, and geospatial analysis run inside `src/workers/compute.worker.ts` with immediate termination & worker respawn on cancellation.

### 2. Three Exploration Modes
| Mode | Purpose & Search Behavior |
|---|---|
| **Mode A — Efficient Search** | Preserves minimal textbook termination criteria (e.g., $\min Q_F + \min Q_B \ge \mu$ for Bidirectional Dijkstra) to expand only what is mathematically required. |
| **Mode B — Deep Exploration *(Default)*** | Balanced educational traversal recording **candidate bridge routes**, **frontier meeting events**, and optional **post-optimality extended coverage (`0–50%`)** while preserving the exact optimal path. |
| **Mode C — Full Network Exploration** | Explores every reachable eligible street in the loaded region under active travel profile & turn restrictions (including side roads and dead ends), reports reachable network coverage `%`, ignores disconnected islands honestly, and preserves/reveals the exact optimal Start→End route. Also includes dedicated **Full Network Sweep** (`full_bfs` / `full_dfs`) when no destination is set. |

### 3. Routing Objectives & Supported Algorithms
- **Shortest Distance (`shortest`)**: Edge cost = physical length in meters. Admissible haversine lower bound for A*.
- **Fastest Route (`fastest`)**: Edge cost = travel time in seconds (`length / profileSpeed`). Admissible time lower bound scaled by maximum permitted graph speed.
- **Minimum-Hop / Unweighted**: **BFS** & **Bidirectional BFS** minimize traversed edge count rather than distance or time, clearly labeled in the UI and optimality explanation panel.

| Algorithm | Domains | Guarantee (`shortest` / `fastest`) | Forward (`→`) | Reverse (`←`) | Bidirectional (`⇄`) |
|---|---|---|---|---|---|
| **A\*** | Road Graph & Grid | **Optimal** | Yes | Yes | Yes (`Bi-A*`) |
| **Dijkstra's** | Road Graph & Grid | **Optimal** | Yes | Yes | Yes (`Bi-Dijkstra`) |
| **Bidirectional A\* *(Default)*** | Road Graph & Grid | **Optimal** | Uses `A*` | Uses `A*` | Yes (Balanced potentials + $\mu$ bound) |
| **Bidirectional Dijkstra** | Road Graph & Grid | **Optimal** | Uses `Dijkstra` | Uses `Dijkstra` | Yes ($\text{top}_F + \text{top}_B \ge \mu$) |
| **Yen's K-Shortest Paths** | Road Graph | **Optimal Top-K** | Yes | No | No |
| **Lifelong Planning A\* (LPA\*)** | Road Graph | **Optimal (Incremental)** | Yes | Yes | No |
| **D\* Lite** | Road Graph | **Optimal (Incremental)** | Yes | Yes | No |
| **Weighted A\* ($\varepsilon = 1.5$)** | Road Graph & Grid | **Bounded Suboptimal ($\le 1.5\times$)** | Yes | Yes | Gated |
| **BFS / Bidirectional BFS** | Road Graph & Grid | **Optimal Equal-Cost / Min-Hop Only** | Yes | Yes | Yes |
| **Greedy Best-First** | Road Graph & Grid | **Not Optimal** | Yes | Yes | Gated |
| **DFS** | Road Graph & Grid | **Not Optimal (Reachability Demo)** | Yes | Yes | Gated |
| **Jump Point Search (JPS)** | 8-Dir Uniform Grid | **Optimal (Grid Only)** | Yes | No | No |
| **Full Network Sweep (`full_bfs` / `full_dfs`)** | Road Graph | **Component Reachability** | Yes | Gated | Gated |

### 4. Multiple Alternative Routes
- Powered by turn-restriction-aware **Yen's K-Shortest Loopless Paths**: compute **Best Only**, **Top 3**, **Top 5**, or **Up to 10 Routes**.
- Each alternative is independently verified via `verifyLegalGraphPath`, includes total distance, estimated travel time, **% cost difference** vs. best route, and **% shared-edge overlap**, with optional **Diversity Filtering** (`<= 85%` overlap threshold) and click-to-highlight/isolate controls.

### 5. Specialized Workspaces
- **Algorithm Comparison Lab (`/compare`)**: Side-by-side synchronized maps comparing 2–4 algorithms on an identical immutable graph, automated weighted vs. unweighted fairness warnings, optimality gap calculation, and separated compute vs. playback timers.
- **Benchmarking Lab (`/benchmark`)**: Off-thread Web Worker benchmark runner across bundled city extracts or scalable synthetic networks (`12×12`, `30×30`, `50×50`), seeded node pairs, warm-up runs, `recordingLevel: 'none'` purity mode, median/p95 stats, interactive charts, and downloadable **CSV / JSON** experiment exports.
- **Grid Laboratory (`/sandbox`)**: Educational raster sandbox (`5×5` to `80×80`), weighted terrain (`2×–10×`), multi-waypoint legs, 4/8-directional & corner-cutting policies, deterministic **Recursive Division** & **Randomized Prim's** mazes, undo/redo, and schema-validated JSON import/export.
- **Interactive Learning Mode (`/learn`)**: Editable 12×12 inspection grid with live parent pointers, synchronized pseudocode highlighting, open-set frontier queue viewer, per-cell `(g, h, f)` inspection, and complexity explanations.
- **Dynamic Scenarios Studio (`/scenarios`)**: Immutable `ScenarioOverlay` traffic/closure simulator (road closures, reopenings, congestion, construction delays, scheduled events) explicitly labeled **Simulated Traffic Only**, comparing **Full Dijkstra vs. LPA\* vs. D\* Lite** replanning latency.
- **Geospatial Analysis & Optimization (`/analysis`)**: Distance/time isochrones, connected-component & highway breakdowns, multi-waypoint routing, bounded OD matrices ($N \le 16$), and TSP tours explicitly distinguishing **Exact Held-Karp DP ($N \le 10$)** from **Heuristic Nearest-Neighbor + 2-Opt ($N \le 16$)**.
- **Dataset Manager (`/datasets`)**: Inspect, load, and clear IndexedDB cached street extracts or launch **Offline Bundled City Extracts** (Central Paris, Manhattan Grid, Tokyo Shibuya) without network access.
- **Design System (`/design`)**: Reference gallery for surface, border, typography, and theme visualization tokens.

---

## Appearance: Light, System & Dark Modes + Accessibility

Pathfinder 2.0 supports **Light**, **System**, and **Dark** appearance modes plus a **Color-Blind Friendly Palette**:
- **3-Way Theme Switcher (`TopBar`)**: Switch seamlessly between **Light**, **System** (follows OS `prefers-color-scheme: dark` live via `MediaQueryList` listener), and **Dark**.
- **Zero-Flash Initialization (`src/app/layout.tsx`)**: Restores persisted `theme` (`'light' | 'dark' | 'system'`, defaulting to `'system'`) and `palette` before React hydration using Next.js `<Script id="theme-init" strategy="beforeInteractive">`.
- **Token-Driven UI & Map Contrast (`src/app/globals.css`)**: Synchronizes `color-scheme` CSS properties, dark Leaflet tile filter contrast styling, high-contrast Canvas 2D exploration colors (Cyan/Yellow forward, Purple/Magenta reverse, White shared overlap, Amber dashed candidate, Bright Green optimal route), and optional **Okabe-Ito color-blind palette** (`data-palette="cb"`).

---

## Custom-Box & Street Exploration Workflow

1. **Select Region (Sidebar Section 1)**:
   - Press **`B`** or click **Draw custom rectangle (B)** to drag a rectangle or click two opposite corners (`Esc` cancels cleanly without firing a request).
   - Or click **Use map view (~1.2 km²)**, **Expand (+50%)**, **Fit Start–End**, or load an offline city extract via **Datasets (`/datasets`)** or **Load Offline Paris Demo**.
2. **Place Start & Destination (Section 2)**:
   - Click the map to snap endpoints to the nearest legal street intersection (`snapToEdge` penalizes tiny isolated fragments and shows exact vs. snapped coordinates + offset distance in meters).
   - If endpoints sit outside the loaded box, click **Snap endpoints into box** or run directly to auto-expand the corridor.
3. **Configure & Explore (Sections 3–8)**:
   - Choose Travel Profile, Algorithm, Direction, Objective, Exploration Mode (**A / B / C**), Visualization Presets/Speed, and Alternatives (**Best / Top 3 / Top 5 / Up to 10**), then click **Run road exploration (R)** (or **Explore this box**).
4. **Inspect Live Stats & Structured Results (Sections 9–10)**:
   - Watch **Recorded Events** vs. **Unique Explored Edges**, **Visited Intersections**, **Reachable Coverage %**, separated timings (`Network fetch`, `Graph build`, `Algorithm compute`, `Alternatives compute`, `Active playback`, `Live FPS`), live directional street feed, Turn-by-Turn directions, plain-English **Optimality Guarantee Analysis**, and **Export JSON / CSV**.

### Keyboard Shortcuts
- **`B`**: Toggle custom bounding-box drawing mode
- **`R`**: Run road exploration (or replay completed simulation)
- **`Space`**: Play / Pause exploration animation
- **`ArrowLeft` / `ArrowRight`**: Step backward / forward by 25 exploration events
- **`Esc`**: Cancel active box drawing or abort running network/worker job

---

## API Resilience, Load Balancing & Multi-Tier Caching

- **Cache-First Server Dispatch (`/api/roads`)**: Normalized bounding-box keys (`4` decimal places) are checked in the bounded server LRU cache (1h fresh / 24h stale fallback) and checked for covering-region containment **before** consuming upstream Overpass rate-limit tokens (`X-Cache: HIT`).
- **Load Balancer & Circuit Breaker (`src/infrastructure/network/loadBalancer.ts`, `overpassService.ts`)**: Single-flight deduplication prevents duplicate parallel Overpass hits; `open` or `Retry-After`-cooled mirrors are skipped immediately; structured errors (`LOCAL_RATE_LIMITED`, `UPSTREAM_RATE_LIMITED`, `UPSTREAM_TIMEOUT`, `NETWORK_UNAVAILABLE`, `AREA_TOO_LARGE`) propagate to the UI with live retry countdown timers and non-destructive preservation of previously loaded road extracts.
- **Policy-Compliant Geocoding (`/api/geocode`)**: Explicit-submit Nominatim search (no per-keystroke autocomplete spam), serialized `1 req/sec` upstream throttling, LRU caching, and `User-Agent` identification.
- **System Health Diagnostics (`/api/health`)**: Live endpoint circuit states, latency EWMA, and rate-limiter token telemetry surfaced in the **API & Load Balancer** diagnostic modal.

---

## Architecture Layout

```text
src/
├── app/                     # Next.js 16 App Router pages & /api/{roads,geocode,health} routes
├── components/              # TopBar (Light/System/Dark), HomeWorkspaceStrip, Sidebar (10 sections),
│                            # RoadExplorationCanvas (5 layers), TimelineBar, MapView, Legend, UI primitives
├── domain/                  # Pure TypeScript domain engines (no React/Zustand/Leaflet/DOM imports)
│   ├── analysis/            # Isochrones, OD matrices, network topology stats, multi-waypoint, TSP
│   ├── benchmark/           # Synthetic networks, seeded multi-pair runs, statistical aggregation
│   ├── comparison/          # Weighted vs unweighted fairness checks & optimality gap analysis
│   ├── grid/                # Maze generators, Grid Lab JSON schema validator, heuristic comparison
│   ├── learn/               # Educational trace capture & synchronized pseudocode metadata
│   ├── routing/             # Algorithm registry, direction support, edge state, turn-by-turn, box helpers
│   └── scenario/            # Immutable ScenarioOverlay engine & JSON validation
├── infrastructure/
│   ├── cache/               # Two-tier Memory LRU + IndexedDB dataset persistence + covering lookup
│   ├── datasets/            # Bundled offline city extracts
│   ├── network/             # Overpass service, mirror load balancer / circuit breaker, rate limiters
│   └── workers/             # Strongly typed WorkerClient + transferable protocol + cancel/respawn
├── lib/
│   ├── algorithms/          # Grid & RoadGraph solvers, Mode A/B/C drivers, Yen's K-SP, LPA*, D* Lite
│   ├── data/                # Geo math, CSR RoadGraph builder, rasterizer, SpatialIndex & snapping
│   ├── utils/               # Dynamic theme CSS-variable reader & color utilities
│   └── viz/                 # Elapsed-time playbackTiming engine, useRoadPlayback hook, Canvas renderers
├── rendering/               # ReplayCheckpointManager for instant backward canvas scrubbing
├── store/                   # Zustand global state (useSimStore) & narrow shallow selectors
└── workers/                 # compute.worker.ts (network build, routing, benchmark, analysis)
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/AUDIT.md](docs/AUDIT.md), [docs/ROADMAP.md](docs/ROADMAP.md), [docs/PERFORMANCE_BASELINE.md](docs/PERFORMANCE_BASELINE.md), and [DECISIONS.md](DECISIONS.md) (`ADR-001`–`ADR-022`).

---

## Getting Started

### Prerequisites
- **Node.js 22+** and **npm**
- Optional environment customization in `.env.local` (see `.env.example` for `NOMINATIM_USER_AGENT` and `OVERPASS_API_URL`; no database or paid API key required).

```bash
# 1. Install dependencies from lockfile
npm ci

# 2. Optional: copy default environment variables
cp .env.example .env.local

# 3. Start local development server (Turbopack)
npm run dev
```

Open `http://localhost:3000` in your browser.

---

## Verification & Testing Scripts

```bash
npm run lint        # ESLint checks across TypeScript/React files
npm run typecheck   # Strict TypeScript compiler check (tsc --noEmit)
npm test            # Vitest suite (25 files, 143 unit/integration tests)
npm run build       # Production Next.js 16 Turbopack build (15 routes)
npm run test:e2e    # Playwright Chromium end-to-end workflows (9 specs, mocked external APIs)
npm run benchmark   # Benchmark engine verification tests
```

---

## Observed Performance & Benchmarks

Measured on reference hardware (`Windows`, `Node.js` runtime; see [docs/PERFORMANCE_BASELINE.md](docs/PERFORMANCE_BASELINE.md)):
- **Security Audit**: Resolved `11` advisories down to **`0` vulnerabilities** across dependencies.
- **Production Compilation (`next build` / Turbopack)**: Compiled in **`2.6s`** (down from `15.0s` Webpack baseline).
- **200×200 Optimal Grid Search (JPS vs A\*)**: A\* visited `11,113` cells (`6.176 ms`) vs. Jump Point Search **`6` jump points (`0.832 ms`)** (**7.4× speedup**, identical optimal cost `305.061`).
- **70×70 RoadGraph (Weighted A\* vs A\*)**: A\* explored `4,831` nodes (`4.388 ms`) vs. Weighted A\* **`140` nodes (`0.357 ms`; `0.329 ms` with `recordingLevel: 'none'`)**.
- **200×200 Grid DFS Memory/Speed**: Reduced recorded steps from `232,570` (`8.635 ms`) to **`79,306` (`4.128 ms`)** (**-65.9% allocations**, `2.09×` faster).

---

## Known Limitations
- **Priority C Speedups (ALT Landmarks / Contraction Hierarchies)**: Deferred until larger continent-scale graph extracts require client-side landmark preprocessing tables.
- **External Public API Quotas**: Live uncached geocoding and vector queries rely on public Nominatim / Overpass rate limits; bundled extracts in `/datasets` and locally cached IndexedDB regions operate fully offline.
- **Simulated Traffic Scenarios**: Delays and closures in `/scenarios` and `/compare` are deterministic synthetic overlays (`isSimulated: true`) for algorithmic evaluation rather than real-time GPS feeds.

---

## License & Attribution
Map tiles, geocoding results, and road vector data courtesy of **© OpenStreetMap contributors** (ODbL).
