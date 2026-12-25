'use client';

import React, { useState, useEffect, useRef } from 'react';
import { useSimStore } from '@/store/useSimStore';
import { Search, X, MapPin } from 'lucide-react';
import { Spinner } from '@/components/ui';

interface GeocodeResult {
  place_id: number | string;
  display_name: string;
  lat: number;
  lon: number;
  type?: string;
}

export function SearchBar() {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<GeocodeResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [selectedIndex, setSelectedIndex] = useState<number>(-1);
  const containerRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const setFlyToTarget = useSimStore((s) => s.setFlyToTarget);

  const handleQueryChange = (val: string) => {
    setQuery(val);
    setSearchError(null);
    if (!val.trim()) {
      abortRef.current?.abort();
      setResults([]);
      setIsOpen(false);
      setSelectedIndex(-1);
    }
  };

  // Click outside listener & abort cleanup on unmount
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      abortRef.current?.abort();
    };
  }, []);

  // Explicit search submission (complies with public Nominatim usage policy: no type-ahead autocomplete)
  const executeSearch = async () => {
    const trimmed = query.trim();
    if (!trimmed) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setSearchError(null);
    try {
      const res = await fetch(`/api/geocode?q=${encodeURIComponent(trimmed)}`, {
        signal: controller.signal,
      });
      const payload = await res.json();
      if (!res.ok) {
        throw new Error(payload?.error || 'Geocoding request failed');
      }
      const data = Array.isArray(payload) ? (payload as GeocodeResult[]) : [];
      setResults(data);
      setIsOpen(true);
      setSelectedIndex(data.length > 0 ? 0 : -1);
    } catch (err: unknown) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      setResults([]);
      setIsOpen(true);
      setSearchError(err instanceof Error ? err.message : 'Search failed');
    } finally {
      if (abortRef.current === controller) {
        setLoading(false);
      }
    }
  };

  const handleSelect = (item: GeocodeResult) => {
    setFlyToTarget({ lat: item.lat, lng: item.lon, zoom: 15 });
    setQuery(item.display_name.split(',')[0]);
    setIsOpen(false);
    setSelectedIndex(-1);
    setSearchError(null);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (isOpen && selectedIndex >= 0 && selectedIndex < results.length) {
        handleSelect(results[selectedIndex]);
      } else {
        void executeSearch();
      }
      return;
    }

    if (!isOpen || results.length === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex((prev) => (prev < results.length - 1 ? prev + 1 : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex((prev) => (prev > 0 ? prev - 1 : results.length - 1));
    } else if (e.key === 'Escape') {
      setIsOpen(false);
    }
  };

  return (
    <div ref={containerRef} className="relative w-full max-w-sm">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void executeSearch();
        }}
        className="relative flex items-center"
      >
        <div className="absolute left-2.5 text-fg-subtle pointer-events-none flex items-center justify-center">
          {loading ? <Spinner size={16} /> : <Search size={16} />}
        </div>

        <input
          type="text"
          value={query}
          onChange={(e) => handleQueryChange(e.target.value)}
          onFocus={() => (results.length > 0 || searchError) && setIsOpen(true)}
          onKeyDown={handleKeyDown}
          placeholder="Search city or area (press Enter)..."
          aria-label="Search city or neighborhood"
          className="w-full h-8 pl-8 pr-16 bg-surface-2 text-fg text-xs rounded-md border border-line focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-bg placeholder:text-fg-subtle transition-colors duration-150"
        />

        {query && (
          <button
            type="button"
            onClick={() => {
              abortRef.current?.abort();
              setQuery('');
              setResults([]);
              setSearchError(null);
              setIsOpen(false);
            }}
            aria-label="Clear search query"
            className="absolute right-10 p-0.5 text-fg-subtle hover:text-fg transition-colors"
          >
            <X size={14} />
          </button>
        )}

        <button
          type="submit"
          disabled={!query.trim() || loading}
          aria-label="Submit location search"
          className="absolute right-1.5 px-1.5 py-0.5 text-[11px] font-medium rounded bg-surface border border-line text-fg-muted hover:text-fg disabled:opacity-40 transition-colors"
        >
          Go
        </button>
      </form>

      {/* Results Dropdown */}
      {isOpen && (
        <ul
          role="listbox"
          className="absolute z-50 left-0 right-0 mt-1 bg-surface border border-line rounded-md shadow-sm overflow-hidden max-h-60 overflow-y-auto divide-y divide-line text-xs"
        >
          {searchError && (
            <li className="px-3 py-2 text-danger text-xs">{searchError}</li>
          )}
          {!searchError && results.length === 0 && !loading && (
            <li className="px-3 py-2 text-fg-subtle text-xs">
              No locations found. Try a broader city or neighborhood name.
            </li>
          )}
          {results.map((item, idx) => (
            <li
              key={`${item.place_id}-${idx}`}
              role="option"
              aria-selected={selectedIndex === idx}
              onClick={() => handleSelect(item)}
              onMouseEnter={() => setSelectedIndex(idx)}
              className={`px-3 py-2 cursor-pointer flex items-start gap-2 transition-colors duration-150 ${
                selectedIndex === idx
                  ? 'bg-surface-2 text-fg font-medium'
                  : 'text-fg-muted hover:bg-surface-2 hover:text-fg'
              }`}
            >
              <MapPin size={14} className="text-fg-subtle mt-0.5 shrink-0" />
              <div className="flex flex-col min-w-0">
                <span className="truncate text-fg font-normal">
                  {item.display_name.split(',')[0]}
                </span>
                <span className="text-[11px] text-fg-subtle truncate">
                  {item.display_name}
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default SearchBar;
