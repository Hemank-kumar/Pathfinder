'use client';

import React, { useEffect } from 'react';
import Link from 'next/link';
import { ThemeMode } from '@/domain/types';
import { useSimStore } from '@/store/useSimStore';
import { SearchBar } from './SearchBar';
import { IconButton } from '@/components/ui';
import { Sun, Moon, Monitor, SlidersHorizontal, MapPin } from 'lucide-react';

const PRESETS = [
  { name: 'Paris', lat: 48.8566, lng: 2.3522 },
  { name: 'Manhattan', lat: 40.758, lng: -73.9855 },
  { name: 'Tokyo', lat: 35.6762, lng: 139.6503 },
  { name: 'Bareilly', lat: 28.367, lng: 79.4304 },
];

const THEME_OPTIONS: Array<{
  mode: ThemeMode;
  label: string;
  title: string;
  Icon: typeof Sun;
}> = [
  { mode: 'light', label: 'Light', title: 'Light mode', Icon: Sun },
  { mode: 'system', label: 'System', title: 'Follow system preference', Icon: Monitor },
  { mode: 'dark', label: 'Dark', title: 'Dark mode', Icon: Moon },
];

export function TopBar() {
  const themeMode = useSimStore((s) => s.themeMode);
  const setThemeMode = useSimStore((s) => s.setThemeMode);
  const initThemeFromStorage = useSimStore((s) => s.initThemeFromStorage);
  const syncSystemTheme = useSimStore((s) => s.syncSystemTheme);
  const setFlyToTarget = useSimStore((s) => s.setFlyToTarget);
  const mobileSheetOpen = useSimStore((s) => s.mobileSheetOpen);
  const setMobileSheetOpen = useSimStore((s) => s.setMobileSheetOpen);

  // Sync persisted theme ('light' | 'dark' | 'system') and watch live OS changes when in system mode
  useEffect(() => {
    initThemeFromStorage();
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mql = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => syncSystemTheme();
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, [initThemeFromStorage, syncSystemTheme]);

  return (
    <header className="h-12 w-full bg-surface border-b border-line px-4 flex items-center justify-between gap-3 shrink-0 select-none z-30">
      {/* App Title */}
      <div className="flex items-center gap-3 shrink-0">
        <Link
          href="/"
          className="text-base font-semibold text-fg hover:text-primary transition-colors leading-none"
        >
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

        {/* Link to Design System (Workspace navigation lives in HomeWorkspaceStrip) */}
        <Link
          href="/design"
          className="text-xs text-fg-subtle hover:text-fg px-2 py-1 rounded transition-colors hidden md:block"
        >
          Design
        </Link>

        {/* Light / System / Dark Segmented Theme Switcher */}
        <div
          role="radiogroup"
          aria-label="Theme mode"
          className="flex items-center gap-0.5 p-0.5 rounded-md bg-surface-2 border border-line"
        >
          {THEME_OPTIONS.map(({ mode, label, title, Icon }) => {
            const active = themeMode === mode;
            return (
              <button
                key={mode}
                type="button"
                role="radio"
                aria-checked={active}
                aria-label={`${label} theme`}
                title={title}
                onClick={() => setThemeMode(mode)}
                className={`flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium transition-colors ${
                  active
                    ? 'bg-surface text-fg shadow-xs border border-line'
                    : 'text-fg-muted hover:text-fg border border-transparent'
                }`}
              >
                <Icon size={13} />
                <span className="hidden sm:inline">{label}</span>
              </button>
            );
          })}
        </div>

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
