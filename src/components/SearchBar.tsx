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
  const [selectedIndex, setSelectedIndex] = useState<number>(-1);
  const containerRef = useRef<HTMLDivElement>(null);
  const setFlyToTarget = useSimStore((s) => s.setFlyToTarget);

  const handleQueryChange = (val: string) => {
    setQuery(val);
    if (!val.trim()) {
      setResults([]);
      setIsOpen(false);
    }
  };

  useEffect(() => {
    if (!query.trim()) return;

    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await fetch(`/api/geocode?q=${encodeURIComponent(query.trim())}`);
        if (!res.ok) throw new Error('Geocoding request failed');
        const data: GeocodeResult[] = await res.json();
        setResults(data);
        setIsOpen(data.length > 0);
        setSelectedIndex(-1);
      } catch (err) {
        console.error('Geocoding error:', err);
        setResults([]);
      } finally {
        setLoading(false);
      }
    }, 500);

    return () => clearTimeout(timer);
  }, [query]);

  // Click outside listener
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleSelect = (item: GeocodeResult) => {
    setFlyToTarget({ lat: item.lat, lng: item.lon, zoom: 15 });
    setQuery(item.display_name.split(',')[0]);
    setIsOpen(false);
    setSelectedIndex(-1);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (!isOpen || results.length === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex((prev) => (prev < results.length - 1 ? prev + 1 : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex((prev) => (prev > 0 ? prev - 1 : results.length - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (selectedIndex >= 0 && selectedIndex < results.length) {
        handleSelect(results[selectedIndex]);
      } else if (results.length > 0) {
        handleSelect(results[0]);
      }
    } else if (e.key === 'Escape') {
      setIsOpen(false);
    }
  };

  return (
    <div ref={containerRef} className="relative w-full max-w-sm">
      <div className="relative flex items-center">
        <div className="absolute left-2.5 text-fg-subtle pointer-events-none flex items-center justify-center">
          {loading ? <Spinner size={16} /> : <Search size={16} />}
        </div>

        <input
          type="text"
          value={query}
          onChange={(e) => handleQueryChange(e.target.value)}
          onFocus={() => results.length > 0 && setIsOpen(true)}
          onKeyDown={handleKeyDown}
          placeholder="Search city or neighborhood..."
          aria-label="Search city or neighborhood"
          className="w-full h-8 pl-8 pr-7 bg-surface-2 text-fg text-xs rounded-md border border-line focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-bg placeholder:text-fg-subtle transition-colors duration-150"
        />

        {query && (
          <button
            type="button"
            onClick={() => {
              setQuery('');
              setResults([]);
              setIsOpen(false);
            }}
            aria-label="Clear search query"
            className="absolute right-2 p-0.5 text-fg-subtle hover:text-fg transition-colors"
          >
            <X size={14} />
          </button>
        )}
      </div>

      {/* Results Dropdown */}
      {isOpen && (
        <ul
          role="listbox"
          className="absolute z-50 left-0 right-0 mt-1 bg-surface border border-line rounded-md shadow-sm overflow-hidden max-h-60 overflow-y-auto divide-y divide-line text-xs"
        >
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
