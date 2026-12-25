# Pathfinder 2.0 Architecture

Date: 2026-12-25

---

## 1. Current Architecture (Verified)

Pathfinder is currently a Next.js 16 App Router monolithic web application:

- **Presentation (`src/app/`, `src/components/`)**: Pages for simulator (`/`), grid sandbox (`/sandbox`), and design showcase (`/design`). Leaflet map (`MapView.tsx`) plus Canvas 2D overlays (`RoadCanvasOverlay.tsx`, `RoadExplorationCanvas.tsx`).
- **State (`src/store/useSimStore.ts`)**: Single 637-line Zustand store holding viewport, bounds, grid matrix, CSR graph, spatial index, waypoints, comparison state, 60 Hz playback cursors, and UI preferences.
- **Algorithms (`src/lib/algorithms/`, `src/lib/algorithms/graphVersions/`)**: Pure TypeScript grid functions and CSR graph functions, currently without a shared registry or capability contract.
- **Data & Geospatial (`src/lib/data/`)**: Haversine geometry (`geo.ts`), Bresenham grid rasterizer (`rasterize.ts`), radial grid snapping (`snapping.ts`), CSR graph builder (`buildGraph.ts`), and grid-bucket node snapper (`graphSnapping.ts`).
- **Rendering (`src/lib/viz/`)**: Edge projection, batched Canvas 2D drawing, final path reveal, and `useRoadPlayback` RAF hook.
- **API Routes (`src/app/api/`)**: `/api/geocode` and `/api/roads` Next.js route handlers with process-local in-memory `Map` caches.

---

## 2. Target Architecture (Pathfinder 2.0 Modular Monolith)

We retain Next.js App Router, React, TypeScript, Tailwind CSS, Zustand, Leaflet, and Canvas 2D, and evolve cleanly into separated layers with strict downward dependencies:

```text
Presentation / Features  ──▶  Application / Orchestration  ──▶  Domain Core (Pure TS)
        │                                │                               ▲
        ▼                                ▼                               │
  Canvas / Replay               Infrastructure (Workers, Cache, OSM) ────┘
```

### Layer Responsibilities

1. **Domain Core (`src/domain/`)** — Pure TypeScript, zero dependencies on React, Zustand, Leaflet, DOM, or `fetch`:
   - `graph/`: CSR `RoadGraph`, connected-component metadata, original OSM IDs, travel-profile edge filters, turn-restriction state, spatial index (node + edge snapping), and graph validation.
   - `grid/`: `GridData`, corner-cutting policies, maze generators (seeded), and terrain weights.
   - `routing/`: Unified algorithm interface, capability metadata, registry, lexicographic `(f, h, nodeId)` priority queue, grid & graph algorithms (core + Priority A/B/C), and typed recording (`none` | `compact` | `full`).
   - `scenario/`: Immutable overlay model (closed edges, speed/cost multipliers, construction zones, scheduled events) and seeded scenario generator.
2. **Application Layer (`src/application/`)**:
   - `routing/`: Job lifecycle state machine (`idle` → `loading` → `building_graph` → `ready` → `computing` → `completed` / `cancelled` / `failed`), request-ID stale protection, and multi-waypoint/analysis orchestration.
   - `simulation/`: Dynamic replanning comparison (full recompute vs LPA* / D* Lite) and delay/delta computation.
   - `benchmark/`: Warm-up, repetitions, `performance.now()` timing, median/p95 stats, optimality gap, and CSV/JSON export.
3. **Web Worker Execution Layer (`src/workers/`, `src/infrastructure/workers/`)**:
   - Typed worker protocol with `requestId`, `progress`, `cancel`, `error`, transferable `ArrayBuffer`s, cooperative cancellation, and worker termination/recovery.
   - Offloads road parsing, graph construction, rasterization, spatial indexing, pathfinding, and benchmarks.
4. **Canvas Rendering & Replay Engine (`src/rendering/`)**:
   - Separated layers: static base network, visited/frontier overlay, final route, and interactive markers/overlays.
   - Viewport culling, DPR scaling, zoom-dependent detail, buffer reuse, time-budgeted RAF scheduling, periodic replay checkpoints for fast backward seeking, and frame cursors stored in refs rather than React state.
5. **Geospatial Provider & Caching Layer (`src/infrastructure/`)**:
   - `providers/`: Interfaces and implementations for geocoding (explicit search for Nominatim), road networks (Overpass JSON + bundled datasets), and attribution. Rate-limiting queue, retry with jittered exponential backoff, timeouts, and bbox/size limits.
   - `cache/`: Two-tier client cache (bounded in-memory LRU + versioned IndexedDB) keyed by bounds, provider, graph builder version, and profile, plus Dataset Manager inspection/deletion and offline support.
6. **State Management (`src/store/`)**:
   - Narrow, domain-split Zustand stores (`mapStore`, `graphStore`, `routingStore`, `playbackStore`, `scenarioStore`, `benchmarkStore`, `preferencesStore`) with fine-grained selectors.
7. **Feature UI Modules (`src/features/`, `src/app/`)**:
   - Dedicated navigation & workspaces: Simulator (`/`), Grid Lab (`/grid-lab` / `/sandbox`), Compare (`/compare`), Benchmark (`/benchmark`), Scenarios (`/scenarios`), Learn (`/learn`), and Dataset Manager (`/datasets`), preserving the Section 5 flat neutral design system.

---

## 3. Proposed Folder Structure

```text
src/
  domain/
    graph/            # RoadGraph types, CSR builder, components, spatial index, profiles
    grid/             # Grid types, maze generators, rasterizer, snapping
    routing/          # Unified registry, capabilities, priority queue, core + advanced algos
    scenario/         # Immutable road overlay model, seeded traffic/closure generators
    analysis/         # Matrices, isochrones, reachability, TSP heuristics
  application/
    routing/          # Job lifecycle coordinator, stale-response & cancellation control
    simulation/       # Dynamic scenario runner & incremental vs full replanning stats
    benchmark/        # Benchmark harness, stats (median/p95), CSV/JSON serializers
  infrastructure/
    providers/        # Geocoding & Overpass/bundled road providers, rate limiter, backoff
    cache/            # Bounded LRU memory cache + versioned IndexedDB cache
    workers/          # Typed worker client, request registry, transferable helpers
  workers/
    compute.worker.ts # Graph build, rasterize, spatial index, routing & benchmark worker
  rendering/
    canvas/           # Viewport culling, layered Canvas 2D renderer, DPR & theme colors
    replay/           # Checkpointed replay controller, RAF scheduler, recording levels
  store/              # Domain-split Zustand stores + narrow selectors
  features/
    simulator/        # Main map simulator panels & synchronized map containers
    grid-lab/         # Expanded grid playground (weights, mazes, undo, import/export)
    compare/          # Fair multi-algorithm comparison lab
    benchmark/        # Benchmark configuration, tables, charts, exports
    scenarios/        # Dynamic road closure/congestion editor & replanning view
    learn/            # Pseudocode stepper, frontier/score inspector, complexity docs
    datasets/         # IndexedDB dataset & bundled region manager
  components/
    ui/               # Section 5 flat primitives
    layout/           # Navigation shell, TopBar, theme/palette toggles
  app/
    api/{geocode,roads}/
    {page,grid-lab,compare,benchmark,scenarios,learn,datasets,design}/
```
