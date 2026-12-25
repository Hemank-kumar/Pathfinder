'use client';

import React, { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowLeft,
  Database,
  HardDrive,
  Trash2,
  Download,
  RefreshCw,
} from 'lucide-react';
import { Button, Card, Badge } from '@/components/ui';
import {
  DatasetMetadata,
  datasetCache,
} from '@/infrastructure/cache/datasetCache';
import {
  BUNDLED_DATASETS,
  BundledDataset,
} from '@/infrastructure/datasets/bundledDatasets';
import { useSimStore } from '@/store/useSimStore';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export default function DatasetsPage() {
  const router = useRouter();
  const loadBundledDataset = useSimStore((s) => s.loadBundledDataset);
  const loadCachedDataset = useSimStore((s) => s.loadCachedDataset);

  const [cachedDatasets, setCachedDatasets] = useState<DatasetMetadata[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const refreshList = useCallback(async () => {
    setLoadingList(true);
    try {
      const list = await datasetCache.listDatasets();
      setCachedDatasets(list);
    } finally {
      setLoadingList(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    datasetCache.listDatasets().then((list) => {
      if (active) {
        setCachedDatasets(list);
        setLoadingList(false);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const handleLoadBundled = async (dataset: BundledDataset) => {
    setBusyId(dataset.id);
    setStatusMessage(null);
    try {
      const ok = await loadBundledDataset(dataset);
      if (ok) {
        router.push('/');
      } else {
        setStatusMessage('Failed to load bundled dataset.');
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleLoadCached = async (meta: DatasetMetadata) => {
    setBusyId(meta.key);
    setStatusMessage(null);
    try {
      const ok = await loadCachedDataset(meta.key);
      if (ok) {
        router.push('/');
      } else {
        setStatusMessage('Cached dataset expired or could not be loaded.');
        await refreshList();
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteCached = async (key: string) => {
    await datasetCache.deleteDataset(key);
    await refreshList();
  };

  const handleClearAll = async () => {
    await datasetCache.clearAll();
    await refreshList();
    setStatusMessage('Cleared all cached browser datasets.');
  };

  const totalCachedBytes = cachedDatasets.reduce((acc, d) => acc + d.byteSize, 0);

  return (
    <div className="min-h-screen bg-bg text-fg overflow-y-auto">
      <header className="h-12 w-full bg-surface border-b border-line px-4 flex items-center justify-between gap-4 sticky top-0 z-20">
        <div className="flex items-center gap-3">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-xs text-fg-muted hover:text-fg transition-colors"
          >
            <ArrowLeft size={16} />
            <span>Back to Simulator</span>
          </Link>
          <span className="text-line-strong">|</span>
          <h1 className="text-base font-semibold text-fg">Dataset Manager</h1>
        </div>

        <div className="flex items-center gap-2">
          <Badge variant="neutral" className="font-mono text-[11px]">
            {cachedDatasets.length} cached · {formatBytes(totalCachedBytes)}
          </Badge>
          <Button
            variant="secondary"
            leadingIcon={<RefreshCw size={14} />}
            onClick={() => void refreshList()}
          >
            Refresh
          </Button>
          {cachedDatasets.length > 0 && (
            <Button
              variant="ghost"
              leadingIcon={<Trash2 size={14} />}
              onClick={() => void handleClearAll()}
            >
              Clear cache
            </Button>
          )}
        </div>
      </header>

      <main className="max-w-5xl mx-auto p-6 space-y-6">
        {statusMessage && (
          <div className="p-3 rounded-md border border-line bg-surface-2 text-xs text-fg">
            {statusMessage}
          </div>
        )}

        <section className="space-y-3">
          <div className="flex items-center gap-2">
            <Database size={16} className="text-fg-muted" />
            <h2 className="text-sm font-semibold text-fg">
              Bundled Offline Extracts
            </h2>
          </div>
          <p className="text-xs text-fg-subtle">
            Pre-packaged road networks that load instantly without internet access or external OpenStreetMap requests.
          </p>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {BUNDLED_DATASETS.map((ds) => (
              <Card
                key={ds.id}
                title={ds.name}
                description={ds.description}
                action={<Badge variant="success">Offline ready</Badge>}
              >
                <div className="flex items-center justify-between pt-2 border-t border-line text-xs">
                  <span className="font-mono text-fg-muted">
                    {ds.roads.length} ways · {ds.turnRestrictions.length} restrictions
                  </span>
                  <Button
                    variant="primary"
                    loading={busyId === ds.id}
                    leadingIcon={<Download size={14} />}
                    onClick={() => void handleLoadBundled(ds)}
                  >
                    Load in Simulator
                  </Button>
                </div>
              </Card>
            ))}
          </div>
        </section>

        <section className="space-y-3">
          <div className="flex items-center gap-2">
            <HardDrive size={16} className="text-fg-muted" />
            <h2 className="text-sm font-semibold text-fg">
              Locally Cached Road Networks (IndexedDB)
            </h2>
          </div>

          {loadingList ? (
            <Card>
              <p className="text-xs text-fg-subtle">Inspecting local IndexedDB cache...</p>
            </Card>
          ) : cachedDatasets.length === 0 ? (
            <Card>
              <p className="text-xs text-fg-subtle">
                No cached OpenStreetMap regions stored yet. Select an area in the main Simulator or load a bundled extract above.
              </p>
            </Card>
          ) : (
            <div className="space-y-3">
              {cachedDatasets.map((meta) => (
                <Card key={meta.key}>
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-fg truncate">
                          {meta.label}
                        </span>
                        <Badge variant="neutral">{meta.source.toUpperCase()}</Badge>
                      </div>
                      <div className="text-[11px] font-mono text-fg-muted">
                        {meta.nodeCount.toLocaleString()} nodes · {meta.edgeCount.toLocaleString()} edges · {meta.componentCount} components · {formatBytes(meta.byteSize)}
                      </div>
                      <div className="text-[11px] font-mono text-fg-subtle truncate">
                        Key: {meta.key}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <Button
                        variant="secondary"
                        loading={busyId === meta.key}
                        onClick={() => void handleLoadCached(meta)}
                      >
                        Load
                      </Button>
                      <Button
                        variant="ghost"
                        leadingIcon={<Trash2 size={14} />}
                        onClick={() => void handleDeleteCached(meta.key)}
                      >
                        Delete
                      </Button>
                    </div>
                  </div>
                </Card>
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
