import { MapBounds, RawTurnRestriction, RoadWay, TravelProfile } from '@/domain/types';
import {
  SerializedRoadGraph,
  deserializeRoadGraph,
  serializeRoadGraph,
} from '@/infrastructure/workers/protocol';
import { RoadGraph } from '@/lib/data/buildGraph';
import { GridMatrixData } from '@/lib/data/rasterize';

export const CACHE_SCHEMA_VERSION = 'v2';
export const GRAPH_BUILDER_VERSION = '2.1.0';

const DB_NAME = 'pathfinder_v2_cache';
const DB_VERSION = 1;
const STORE_DATASETS = 'datasets';
const STORE_META = 'meta';

const DEFAULT_DATASET_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const MAX_MEMORY_ENTRIES = 6;
const MAX_IDB_BYTES = 50 * 1024 * 1024; // 50 MB
const MAX_IDB_ENTRIES = 25;

export interface DatasetCacheKeyParams {
  bounds: MapBounds;
  providerId: string;
  profile?: TravelProfile;
  graphBuilderVersion?: string;
}

export interface DatasetMetadata {
  key: string;
  label: string;
  providerId: string;
  bounds: MapBounds;
  nodeCount: number;
  edgeCount: number;
  componentCount: number;
  roadCount: number;
  byteSize: number;
  createdAt: number;
  lastAccessedAt: number;
  expiresAt: number;
  source: 'osm' | 'bundled';
}

export interface CachedNetworkRecord {
  meta: DatasetMetadata;
  roads: RoadWay[];
  turnRestrictions: RawTurnRestriction[];
  graph: SerializedRoadGraph;
  gridData: GridMatrixData;
}

export interface LoadedNetworkBundle {
  meta: DatasetMetadata;
  roads: RoadWay[];
  turnRestrictions: RawTurnRestriction[];
  graph: RoadGraph;
  gridData: GridMatrixData;
}

export function buildDatasetCacheKey(params: DatasetCacheKeyParams): string {
  const {
    bounds,
    providerId,
    profile = 'driving',
    graphBuilderVersion = GRAPH_BUILDER_VERSION,
  } = params;
  const b = `${bounds.south.toFixed(4)},${bounds.west.toFixed(4)},${bounds.north.toFixed(4)},${bounds.east.toFixed(4)}`;
  return `${CACHE_SCHEMA_VERSION}|${providerId}|gb:${graphBuilderVersion}|p:${profile}|${b}`;
}

export function estimateBundleBytes(
  graph: SerializedRoadGraph,
  grid: GridMatrixData,
  roadsCount: number
): number {
  const typedBytes =
    graph.nodeLats.byteLength +
    graph.nodeLngs.byteLength +
    graph.osmNodeIds.byteLength +
    graph.componentIds.byteLength +
    graph.componentSizes.byteLength +
    graph.offsets.byteLength +
    graph.targets.byteLength +
    graph.edgeIds.byteLength +
    graph.lengths.byteLength +
    graph.speeds.byteLength +
    graph.revOffsets.byteLength +
    graph.revSources.byteLength +
    graph.revEdgeIds.byteLength +
    graph.edgeFrom.byteLength +
    graph.edgeTo.byteLength +
    graph.edgeLengths.byteLength +
    graph.edgeSpeeds.byteLength +
    graph.edgeWayIds.byteLength +
    graph.edgeHighwayCodes.byteLength +
    graph.edgeFlags.byteLength +
    graph.edgeGeometryOffsets.byteLength +
    graph.edgeGeometryCoords.byteLength +
    grid.matrix.byteLength;
  return typedBytes + roadsCount * 240;
}

export class BoundedMemoryLRU<V> {
  private readonly map = new Map<string, { value: V; expiresAt: number }>();
  private readonly maxEntries: number;

  constructor(maxEntries: number = MAX_MEMORY_ENTRIES) {
    this.maxEntries = Math.max(1, maxEntries);
  }

  get(key: string, now: number = Date.now()): V | null {
    const entry = this.map.get(key);
    if (!entry) return null;
    if (now >= entry.expiresAt) {
      this.map.delete(key);
      return null;
    }
    this.map.delete(key);
    this.map.set(key, entry);
    return entry.value;
  }

  set(key: string, value: V, expiresAt: number): void {
    if (this.map.has(key)) {
      this.map.delete(key);
    } else if (this.map.size >= this.maxEntries) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey !== undefined) {
        this.map.delete(oldestKey);
      }
    }
    this.map.set(key, { value, expiresAt });
  }

  delete(key: string): void {
    this.map.delete(key);
  }

  clear(): void {
    this.map.clear();
  }

  size(): number {
    return this.map.size;
  }
}

export class DatasetCacheManager {
  private memory = new BoundedMemoryLRU<LoadedNetworkBundle>(MAX_MEMORY_ENTRIES);
  private fallbackStore = new Map<string, CachedNetworkRecord>();
  private dbPromise: Promise<IDBDatabase | null> | null = null;
  private readonly maxIdbBytes: number;
  private readonly maxIdbEntries: number;
  private hits = 0;
  private misses = 0;

  constructor(
    maxIdbBytes: number = MAX_IDB_BYTES,
    maxIdbEntries: number = MAX_IDB_ENTRIES
  ) {
    this.maxIdbBytes = maxIdbBytes;
    this.maxIdbEntries = maxIdbEntries;
  }

  public getCacheStats(): { hits: number; misses: number; memoryEntries: number } {
    return {
      hits: this.hits,
      misses: this.misses,
      memoryEntries: this.memory.size(),
    };
  }

  public async findCoveringNetwork(
    bounds: MapBounds,
    providerId: string,
    profile: TravelProfile = 'driving'
  ): Promise<LoadedNetworkBundle | null> {
    const datasets = await this.listDatasets();
    const expectedPrefix = `${CACHE_SCHEMA_VERSION}|${providerId}|gb:${GRAPH_BUILDER_VERSION}|p:${profile}|`;
    const eps = 1e-4;
    for (const meta of datasets) {
      if (meta.providerId !== providerId) continue;
      if (meta.source === 'osm' && !meta.key.startsWith(expectedPrefix)) continue;
      const b = meta.bounds;
      if (
        b.south <= bounds.south + eps &&
        b.west <= bounds.west + eps &&
        b.north >= bounds.north - eps &&
        b.east >= bounds.east - eps
      ) {
        return this.getNetwork(meta.key);
      }
    }
    return null;
  }

  private openDB(): Promise<IDBDatabase | null> {
    if (typeof indexedDB === 'undefined') {
      return Promise.resolve(null);
    }
    if (this.dbPromise) return this.dbPromise;

    this.dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_DATASETS)) {
            db.createObjectStore(STORE_DATASETS, { keyPath: 'meta.key' });
          }
          if (!db.objectStoreNames.contains(STORE_META)) {
            db.createObjectStore(STORE_META, { keyPath: 'key' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });

    return this.dbPromise;
  }

  public async putNetwork(
    key: string,
    label: string,
    providerId: string,
    bounds: MapBounds,
    roads: RoadWay[],
    turnRestrictions: RawTurnRestriction[],
    graph: RoadGraph,
    gridData: GridMatrixData,
    source: 'osm' | 'bundled' = 'osm',
    ttlMs: number = DEFAULT_DATASET_TTL_MS
  ): Promise<DatasetMetadata> {
    const now = Date.now();
    const serialized = serializeRoadGraph(graph, false);
    const byteSize = estimateBundleBytes(serialized, gridData, roads.length);
    const meta: DatasetMetadata = {
      key,
      label,
      providerId,
      bounds,
      nodeCount: graph.nodeCount,
      edgeCount: graph.edgeCount,
      componentCount: graph.componentCount,
      roadCount: roads.length,
      byteSize,
      createdAt: now,
      lastAccessedAt: now,
      expiresAt: now + ttlMs,
      source,
    };

    const bundle: LoadedNetworkBundle = {
      meta,
      roads,
      turnRestrictions,
      graph,
      gridData,
    };
    this.memory.set(key, bundle, meta.expiresAt);

    const record: CachedNetworkRecord = {
      meta,
      roads,
      turnRestrictions,
      graph: serialized,
      gridData,
    };

    const db = await this.openDB();
    if (!db) {
      this.fallbackStore.set(key, record);
      this.evictFallbackLRU();
      return meta;
    }

    await new Promise<void>((resolve) => {
      const tx = db.transaction([STORE_DATASETS, STORE_META], 'readwrite');
      tx.objectStore(STORE_DATASETS).put(record);
      tx.objectStore(STORE_META).put(meta);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });

    await this.evictIndexedDBLRU(db);
    return meta;
  }

  public async getNetwork(key: string): Promise<LoadedNetworkBundle | null> {
    const now = Date.now();
    const memHit = this.memory.get(key, now);
    if (memHit) {
      this.hits++;
      memHit.meta.lastAccessedAt = now;
      return memHit;
    }

    const db = await this.openDB();
    if (!db) {
      const fb = this.fallbackStore.get(key);
      if (!fb) {
        this.misses++;
        return null;
      }
      if (now >= fb.meta.expiresAt) {
        this.fallbackStore.delete(key);
        this.misses++;
        return null;
      }
      this.hits++;
      fb.meta.lastAccessedAt = now;
      const loaded: LoadedNetworkBundle = {
        meta: fb.meta,
        roads: fb.roads,
        turnRestrictions: fb.turnRestrictions,
        graph: deserializeRoadGraph(fb.graph),
        gridData: fb.gridData,
      };
      this.memory.set(key, loaded, fb.meta.expiresAt);
      return loaded;
    }

    const record = await new Promise<CachedNetworkRecord | null>((resolve) => {
      const tx = db.transaction(STORE_DATASETS, 'readonly');
      const req = tx.objectStore(STORE_DATASETS).get(key);
      req.onsuccess = () => resolve((req.result as CachedNetworkRecord) ?? null);
      req.onerror = () => resolve(null);
    });

    if (!record) {
      this.misses++;
      return null;
    }
    if (now >= record.meta.expiresAt) {
      await this.deleteDataset(key);
      this.misses++;
      return null;
    }

    this.hits++;

    record.meta.lastAccessedAt = now;
    const loaded: LoadedNetworkBundle = {
      meta: record.meta,
      roads: record.roads,
      turnRestrictions: record.turnRestrictions,
      graph: deserializeRoadGraph(record.graph),
      gridData: record.gridData,
    };
    this.memory.set(key, loaded, record.meta.expiresAt);
    return loaded;
  }

  public async listDatasets(): Promise<DatasetMetadata[]> {
    const now = Date.now();
    const db = await this.openDB();
    if (!db) {
      const valid: DatasetMetadata[] = [];
      for (const [k, v] of this.fallbackStore.entries()) {
        if (now >= v.meta.expiresAt) {
          this.fallbackStore.delete(k);
        } else {
          valid.push(v.meta);
        }
      }
      return valid.sort((a, b) => b.lastAccessedAt - a.lastAccessedAt);
    }

    const allMeta = await new Promise<DatasetMetadata[]>((resolve) => {
      const tx = db.transaction(STORE_META, 'readonly');
      const req = tx.objectStore(STORE_META).getAll();
      req.onsuccess = () => resolve((req.result as DatasetMetadata[]) ?? []);
      req.onerror = () => resolve([]);
    });

    const active: DatasetMetadata[] = [];
    for (const m of allMeta) {
      if (now >= m.expiresAt) {
        await this.deleteDataset(m.key);
      } else {
        active.push(m);
      }
    }
    return active.sort((a, b) => b.lastAccessedAt - a.lastAccessedAt);
  }

  public async deleteDataset(key: string): Promise<void> {
    this.memory.delete(key);
    this.fallbackStore.delete(key);
    const db = await this.openDB();
    if (!db) return;

    await new Promise<void>((resolve) => {
      const tx = db.transaction([STORE_DATASETS, STORE_META], 'readwrite');
      tx.objectStore(STORE_DATASETS).delete(key);
      tx.objectStore(STORE_META).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  }

  public async clearAll(): Promise<void> {
    this.memory.clear();
    this.fallbackStore.clear();
    const db = await this.openDB();
    if (!db) return;

    await new Promise<void>((resolve) => {
      const tx = db.transaction([STORE_DATASETS, STORE_META], 'readwrite');
      tx.objectStore(STORE_DATASETS).clear();
      tx.objectStore(STORE_META).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  }

  private evictFallbackLRU(): void {
    const entries = Array.from(this.fallbackStore.values()).sort(
      (a, b) => a.meta.lastAccessedAt - b.meta.lastAccessedAt
    );
    let totalBytes = entries.reduce((acc, e) => acc + e.meta.byteSize, 0);
    let count = entries.length;

    for (const entry of entries) {
      if (count <= this.maxIdbEntries && totalBytes <= this.maxIdbBytes) break;
      this.fallbackStore.delete(entry.meta.key);
      this.memory.delete(entry.meta.key);
      totalBytes -= entry.meta.byteSize;
      count--;
    }
  }

  private async evictIndexedDBLRU(db: IDBDatabase): Promise<void> {
    const allMeta = await new Promise<DatasetMetadata[]>((resolve) => {
      const tx = db.transaction(STORE_META, 'readonly');
      const req = tx.objectStore(STORE_META).getAll();
      req.onsuccess = () => resolve((req.result as DatasetMetadata[]) ?? []);
      req.onerror = () => resolve([]);
    });

    const sorted = [...allMeta].sort((a, b) => a.lastAccessedAt - b.lastAccessedAt);
    let totalBytes = sorted.reduce((acc, m) => acc + m.byteSize, 0);
    let count = sorted.length;
    const toDelete: string[] = [];

    for (const m of sorted) {
      if (count <= this.maxIdbEntries && totalBytes <= this.maxIdbBytes) break;
      toDelete.push(m.key);
      totalBytes -= m.byteSize;
      count--;
    }

    for (const key of toDelete) {
      await this.deleteDataset(key);
    }
  }
}

export const datasetCache = new DatasetCacheManager();
