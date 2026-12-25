# Pathfinder 2.0 Performance Baseline

Date: 2026-12-25  
Script: `scratch/run-baseline.mjs` (executed via Vite SSR module loader against current source)

---

## 1. Reference Environment

- **OS:** Windows (`win32` `10.0.26300`, `x64`)
- **CPU:** 11th Gen Intel(R) Core(TM) i3-1115G4 @ 3.00GHz (4 logical cores)
- **RAM:** 7.75 GB
- **Runtime:** Node.js `v24.18.0`, npm `11.16.0`
- **Framework:** Next.js `16.4.1`, React `19.3.0`, Vitest `5.0.4`, TypeScript `5.9.3`

---

## 2. Baseline Verification Checks

| Check | Command | Result | Duration / Details |
|---|---|---|---|
| Unit & Simulation Tests | `npm.cmd test` (`vitest run`) | **PASS** (10 files, 52/52 tests) | 2.33s total (8% test exec, 53% transform) |
| TypeScript Check | `node ./node_modules/typescript/bin/tsc --noEmit` | **PASS** (0 errors) | — |
| Linter | `npm.cmd run lint` (`eslint`) | **PASS with warnings** (0 errors, 4 warnings) | `RoadCanvasOverlay.tsx:267`, `priorityQueue.ts:109`, `comparisonSim.test.ts:5,67` |
| Production Build (Webpack) | `npm.cmd run build` (`next build --webpack`) | **PASS** | Compile 15.0s, TypeScript 6.7s, Static gen 1154ms |
| Production Build (Turbopack) | `next build` (diagnostic check) | **PASS** | Compile 8.4s, TypeScript 4.5s, Static gen 728ms |
| Security Audit | `npm.cmd audit --json` | **11 vulnerabilities** | 2 critical (`cross-spawn`, `vite`), 9 moderate (`next`, `@typescript-eslint/*`, `minimatch`, `semver`, `typescript-eslint`) |

---

## 3. Computational Baseline (Algorithms & Graph Construction)

Measured with `performance.now()`, warm-up iterations, and multiple repetitions. All runs include full event recording (`Step[]` / `EventCollector`) because no recording-off mode exists yet.

### A. Grid Algorithms (8-directional, Octile heuristic, vertical obstacle barrier at `x = dim/2` for 75% of height, 3 warm-ups, 15 repetitions)

| Grid Size | Algorithm | Median (ms) | p95 (ms) | Visited Nodes | Recorded Steps | Path Cost |
|---|---|---:|---:|---:|---:|---:|
| 120×120 (14,400 cells) | A* | 2.307 | 4.202 | 4,053 | 8,604 | 180.208 |
| 120×120 | Dijkstra | 6.929 | 19.125 | 12,120 | 24,498 | 180.208 |
| 120×120 | BFS | 2.352 | 5.729 | 12,101 | 24,492 | 180.208 |
| 120×120 | DFS | 3.014 | 10.345 | 13,768 | 81,940 | 19,285.813 |
| 120×120 | Greedy | 0.370 | 0.976 | 146 | 871 | 180.208 |
| 200×200 (40,000 cells) | A* | 5.458 | 28.306 | 11,263 | 23,364 | 305.061 |
| 200×200 | Dijkstra | 14.650 | 30.630 | 34,121 | 68,669 | 305.061 |
| 200×200 | BFS | 3.158 | 16.303 | 34,161 | 68,812 | 305.061 |
| 200×200 | DFS | 8.635 | 58.432 | 38,948 | 232,570 | 54,773.941 |
| 200×200 | Greedy | 0.673 | 1.414 | 246 | 1,471 | 305.061 |

*Key observation:* `dfs` emits 232,570 steps on a 40,000-cell grid due to duplicate stack pushes and frontier logging.

### B. Synthetic Road Network Build, Rasterize, SpatialIndex & Search (`shortest` mode, 2–3 warm-ups, 10–15 repetitions)

- **Medium Grid Street Network (`35×35` intersections: 1,225 nodes, 4,760 directed edges)**
  - `buildRoadGraph`: median `7.714 ms`, p95 `36.979 ms`
  - `rasterizeRoadsToGrid(120)`: median `1.383 ms`, p95 `13.424 ms`
  - `new SpatialIndex`: median `0.145 ms`, p95 `0.586 ms`
  - Graph A*: median `0.718 ms`, p95 `2.827 ms`, visited `1,191`, events `2,947`, dist `6,261.5 m`
  - Graph Dijkstra: median `1.161 ms`, p95 `2.019 ms`, visited `1,225`, events `3,604`, dist `6,261.5 m`
  - Graph Greedy: median `0.131 ms`, p95 `0.242 ms`, visited `69`, events `210`, dist `6,262.1 m`
  - Graph BFS: median `0.218 ms`, p95 `0.394 ms`, visited `1,225`, events `2,448`, dist `6,263.2 m` (non-optimal in meters)
  - Graph DFS: median `0.330 ms`, p95 `0.373 ms`, visited `1,225`, events `3,604`, dist `6,261.5 m`

- **Large Grid Street Network (`70×70` intersections: 4,900 nodes, 19,320 directed edges)**
  - `buildRoadGraph`: median `28.147 ms`, p95 `39.133 ms`
  - `rasterizeRoadsToGrid(120)`: median `3.568 ms`, p95 `4.575 ms`
  - `new SpatialIndex`: median `0.884 ms`, p95 `0.982 ms`
  - Graph A*: median `3.472 ms`, p95 `13.699 ms`, visited `4,831`, events `11,931`, dist `6,261.5 m`
  - Graph Dijkstra: median `3.855 ms`, p95 `7.981 ms`, visited `4,900`, events `14,559`, dist `6,261.5 m`
  - Graph Greedy: median `0.243 ms`, p95 `0.266 ms`, visited `139`, events `428`, dist `6,262.1 m`
  - Graph BFS: median `0.593 ms`, p95 `0.975 ms`, visited `4,900`, events `9,798`, dist `6,263.2 m`
  - Graph DFS: median `0.898 ms`, p95 `1.189 ms`, visited `4,831`, events `14,421`, dist `6,261.5 m`

### C. Node Process Memory at End of Baseline Run

- `rss`: `394.5 MB`, `heapUsed`: `75.7 MB`, `arrayBuffers`: `37.1 MB` (includes Vite SSR module loader overhead).

---

## 4. Rendering & Browser Baseline Status

- **Browser FPS / Canvas Frame Time / Browser Heap**: Not yet instrumented in headless Chromium (Playwright is not yet installed). Code inspection confirms severe main-thread rendering overhead (`RoadExplorationCanvas.tsx` re-projecting and running `fullRedraw()` on every `playbackIndex` tick; `RoadCanvasOverlay.tsx` drawing `0..currentStep` rects every frame). Browser telemetry will be added and measured in Phase 3 & Phase 8.

---

## 5. Phase 8 Post-Upgrade Comparative Results (Before vs. After)

Measured on the same reference machine (`win32`, Intel i3-1115G4 4 cores, Node `v24.18.0`, Next.js `16.5.3`) via `scratch/run-phase8-bench.mjs`, `npm.cmd audit`, `next build`, and Playwright Chromium E2E tests.

| Metric | Phase 0 Baseline | Phase 8 Post-Upgrade | Measured Improvement / Change |
|---|---:|---:|---|
| Security Vulnerabilities (`npm audit`) | 11 (2 critical, 9 moderate) | **0 vulnerabilities** | Remediated all 11 advisories (`next@16.5.3`, `vite`, `cross-spawn`, `minimatch`, `semver`) |
| Automated Verification Suite | 52 unit tests, 0 E2E tests | **102 unit/integration + 5 Playwright E2E** | +50 unit tests & full headless Chromium workflow suite |
| ESLint Status | 4 warnings | **0 errors, 0 warnings** | Clean lint gate enforced in CI |
| Production Build (Turbopack) | `--webpack` (`15.0s` compile) | **`next build` Turbopack (`8.5s` compile)** | **-43% compile time**; Web Workers verified live in Chromium |
| 200×200 Grid DFS Recorded Steps | `232,570` steps (`8.635 ms`) | **`79,306` steps (`4.128 ms`)** | **-65.9% step allocations**, **2.09× faster** |
| 200×200 Grid Optimal: A\* vs JPS | A\* `11,113` nodes (`6.176 ms`) | **JPS `6` jump points (`0.832 ms`)** | **7.4× faster** with **-98.9% event count** at exact cost `305.061` |
| 70×70 RoadGraph: A\* vs Weighted A\* (`1.5×`) | A\* `4,831` nodes (`4.388 ms`) | **Weighted A\* `140` nodes (`0.357 ms`)** | **12.3× faster** (`0.329 ms` at `recordingLevel: 'none'`), `+0.01%` gap (`6262.2m` vs `6261.5m`) |
| Benchmark Overhead Toggle (`recordingLevel`) | Always recorded full events | **`'none'` emits `0` events** | Eliminates replay-buffer allocations during compute benchmarking |

