'use client';

import React, { useEffect } from 'react';
import Link from 'next/link';
import { useSimStore } from '@/store/useSimStore';
import { SearchBar } from './SearchBar';
import { IconButton } from '@/components/ui';
import { Sun, Moon, SlidersHorizontal, MapPin } from 'lucide-react';

const PRESETS = [
  { name: 'Paris', lat: 48.8566, lng: 2.3522 },
  { name: 'Manhattan', lat: 40.758, lng: -73.9855 },
  { name: 'Tokyo', lat: 35.6762, lng: 139.6503 },
  { name: 'Bareilly', lat: 28.367, lng: 79.4304 },
];

export function TopBar() {
  const darkMode = useSimStore((s) => s.darkMode);
  const setDarkMode = useSimStore((s) => s.setDarkMode);
  const toggleDarkMode = useSimStore((s) => s.toggleDarkMode);
  const setFlyToTarget = useSimStore((s) => s.setFlyToTarget);
  const mobileSheetOpen = useSimStore((s) => s.mobileSheetOpen);
  const setMobileSheetOpen = useSimStore((s) => s.setMobileSheetOpen);

  // Sync initial dark mode from DOM
  useEffect(() => {
    if (typeof document !== 'undefined') {
      const isDark = document.documentElement.classList.contains('dark');
      setDarkMode(isDark);
    }
  }, [setDarkMode]);

  return (
    <header className="h-12 w-full bg-surface border-b border-line px-4 flex items-center justify-between gap-3 shrink-0 select-none z-30">
      {/* App Title */}
      <div className="flex items-center gap-3 shrink-0">
        <Link href="/" className="text-base font-semibold text-fg hover:text-primary transition-colors leading-none">
          Pathfinder 2.0
        </Link>
      </div>

      {/* Center Search */}
      <div className="flex-1 max-w-sm mx-auto">
        <SearchBar />
      </div>

      {/* Right Actions */}
      <div className="flex items-center gap-1.5 shrink-0">
        {/* Quick Presets (hidden on small viewports) */}
        <div className="hidden xl:flex items-center gap-1 mr-2 text-xs text-fg-subtle">
          <MapPin size={14} className="text-fg-subtle shrink-0" />
          <span className="text-xs text-fg-subtle mr-1">Presets:</span>
          {PRESETS.map((p) => (
            <button
              key={p.name}
              type="button"
              onClick={() => setFlyToTarget({ lat: p.lat, lng: p.lng, zoom: 15 })}
              className="px-2 py-1 text-xs text-fg-muted hover:text-fg hover:bg-surface-2 rounded transition-colors"
            >
              {p.name}
            </button>
          ))}
        </div>

        {/* Links to Labs, Datasets & Design System */}
        <Link
          href="/sandbox"
          className="text-xs text-fg-subtle hover:text-fg px-2 py-1 rounded transition-colors hidden sm:block"
        >
          Grid Lab
        </Link>
        <Link
          href="/compare"
          className="text-xs text-fg-subtle hover:text-fg px-2 py-1 rounded transition-colors hidden sm:block"
        >
          Compare
        </Link>
        <Link
          href="/benchmark"
          className="text-xs text-fg-subtle hover:text-fg px-2 py-1 rounded transition-colors hidden md:block"
        >
          Benchmark
        </Link>
        <Link
          href="/scenarios"
          className="text-xs text-fg-subtle hover:text-fg px-2 py-1 rounded transition-colors hidden lg:block"
        >
          Scenarios
        </Link>
        <Link
          href="/analysis"
          className="text-xs text-fg-subtle hover:text-fg px-2 py-1 rounded transition-colors hidden xl:block"
        >
          Analysis
        </Link>
        <Link
          href="/learn"
          className="text-xs text-fg-subtle hover:text-fg px-2 py-1 rounded transition-colors hidden lg:block"
        >
          Learn
        </Link>
        <Link
          href="/datasets"
          className="text-xs text-fg-subtle hover:text-fg px-2 py-1 rounded transition-colors hidden sm:block"
        >
          Datasets
        </Link>
        <Link
          href="/design"
          className="text-xs text-fg-subtle hover:text-fg px-2 py-1 rounded transition-colors hidden md:block"
        >
          Design
        </Link>

        {/* Theme Toggle Button */}
        <IconButton
          aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
          tooltip={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
          icon={darkMode ? <Sun size={18} /> : <Moon size={18} />}
          onClick={toggleDarkMode}
        />

        {/* Mobile Controls Sheet Toggle */}
        <div className="lg:hidden">
          <IconButton
            aria-label="Toggle simulation controls"
            tooltip="Controls"
            icon={<SlidersHorizontal size={18} />}
            variant={mobileSheetOpen ? 'secondary' : 'ghost'}
            onClick={() => setMobileSheetOpen(!mobileSheetOpen)}
          />
        </div>
      </div>
    </header>
  );
}

export default TopBar;
