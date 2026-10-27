# City Pathfinding Simulator

An interactive, high-performance web application built with **Next.js (App Router)** and **TypeScript** that visualizes pathfinding algorithms on **real-world city maps** (OpenStreetMap road networks).

---

## Features

- **Real City Maps**: Search any city or neighborhood worldwide with autocomplete (via Nominatim & Leaflet).
- **Multiple Algorithms**:
  - **A\* Search**: Optimal and directed using admissible heuristics ($g + h$).
  - **Dijkstra's Algorithm**: Guaranteed optimal uniform-cost exploration ($g$).
  - **Breadth-First Search (BFS)**: Unweighted shortest-path exploration layer by layer.
  - **Depth-First Search (DFS)**: Deep dive demonstration (non-optimal).
  - **Greedy Best-First**: Fast heuristic-guided exploration ($h$).
- **Record, Then Replay Architecture**: Pure algorithmic step logging with 60 fps canvas animation, timeline scrubbing, play/pause, and step-by-step playback.
- **Section 5 Design System**: Calm, neutral productivity tool interface with dark/light themes, color-blind palette mode, and responsive mobile bottom sheet layout.
- **Performance**: Flat typed arrays (`Float32Array`, `Int32Array`) and binary min-heap for microsecond search computation.

---

## Project Status

| Phase | Description | Status |
|---|---|---|
| **Phase 1** | Project Foundation, Design System, & Map Shell | **Completed** |
| **Phase 2** | Algorithm Engine on Plain Grid & Sandbox | **Completed** |
| **Phase 3** | Real Map to Matrix (Roads to Walkable Grid & Snapping) | **Completed** |
| **Phase 4** | Visualization, Timeline Scrubber, & Comparison Mode | *Next* |
| **Phase 5** | Real Road-Graph Mode (Intersection Routing) | *Pending* |
| **Phase 6** | Performance, Web Workers, & Production Deployment | *Pending* |

Architectural decisions are documented in detail in [DECISIONS.md](file:///c:/Users/heman/OneDrive/Desktop/Pathfinder/DECISIONS.md).

---

## Tech Stack

- **Framework**: Next.js 16 (App Router), React 19, TypeScript (strict mode)
- **Styling**: Tailwind CSS v4 with CSS variable design tokens
- **Map**: Leaflet + `react-leaflet` (dynamic import with `ssr: false`)
- **State Management**: Zustand
- **Visualization**: HTML5 Canvas 2D (`ImageData` + typed arrays)
- **Iconography**: `lucide-react`
- **APIs**: OpenStreetMap (Nominatim search, Overpass roads data)
- **Testing**: Vitest unit tests

---

## Getting Started

### Prerequisites

- Node.js 18+ and npm

### Installation & Development

```bash
# Clone the repository
git clone <repo-url>
cd Pathfinder

# Install dependencies
npm install

# Start local dev server
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) in your browser.

### Key Pages

- **Main Simulator**: [http://localhost:3000](http://localhost:3000) - Map, sidebar controls, waypoints, and timeline bar.
- **Design System Showcase**: [http://localhost:3000/design](http://localhost:3000/design) - Visual verification for all UI primitives, tokens, and themes.
- **Algorithm Sandbox**: [http://localhost:3000/sandbox](http://localhost:3000/sandbox) - Grid canvas playground to test algorithms in isolation.

### Running Tests & Build

```bash
# Run unit tests
npm test

# Run linter
npm run lint

# Production build
npm run build
```

---

## Design System Summary (Section 5)

- **Neutral First**: Whites, grays, and near-black surfaces. Expressive colors (`--viz-*`) are confined exclusively to canvas rendering and waypoints.
- **Flat Aesthetics**: Zero gradients, zero glassmorphism, zero neon glows, zero arbitrary drop-shadows.
- **System Typography**: Clean system UI font stack with no external web font requests; monospace strictly for numeric stats and coordinates with `tabular-nums`.
- **Accessibility**: 4.5:1 WCAG AA text contrast, full keyboard navigation, visible focus rings (`--ring`), and color-blind friendly palette toggle (`data-palette="cb"`).

---

## License & Attribution

Map data and geocoding courtesy of **© OpenStreetMap contributors**. Data available under the Open Database License.
