'use client';

import React, {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import {
  LeafletContext,
  LeafletContextInterface,
  createLeafletContext,
} from '@react-leaflet/core';
import { Map as LeafletMap, MapOptions, LatLngBoundsExpression, FitBoundsOptions } from 'leaflet';

export interface SafeMapContainerProps extends MapOptions {
  bounds?: LatLngBoundsExpression;
  boundsOptions?: FitBoundsOptions;
  className?: string;
  id?: string;
  placeholder?: React.ReactNode;
  style?: React.CSSProperties;
  whenReady?: () => void;
  children?: React.ReactNode;
}

/**
 * React 19 Strict Mode & Next.js Activity-safe replacement for react-leaflet's MapContainer.
 * Creates and disposes the LeafletMap strictly inside useEffect and clears `_leaflet_id` on unmount,
 * preventing "Map container is being reused" and stale-pane `appendChild` errors across remounts.
 */
export const SafeMapContainer = forwardRef<LeafletMap, SafeMapContainerProps>(
  function SafeMapContainer(
    {
      bounds,
      boundsOptions,
      center,
      children,
      className,
      id,
      placeholder,
      style,
      whenReady,
      zoom,
      ...options
    },
    forwardedRef
  ) {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const [context, setContext] = useState<LeafletContextInterface | null>(null);

    // Keep initial constructor configuration in refs so pan/zoom prop updates never re-create the map
    const initConfigRef = useRef({
      center,
      zoom,
      bounds,
      boundsOptions,
      whenReady,
      options,
    });

    useImperativeHandle(forwardedRef, () => context?.map as LeafletMap, [context]);

    useEffect(() => {
      const node = containerRef.current;
      if (!node) return;

      // Clear any leftover Leaflet DOM marker from an interrupted mount or Activity cache
      const leafletDom = node as HTMLDivElement & { _leaflet_id?: number };
      if (leafletDom._leaflet_id !== undefined) {
        delete leafletDom._leaflet_id;
      }

      const cfg = initConfigRef.current;
      const map = new LeafletMap(node, cfg.options);

      if (cfg.center != null && cfg.zoom != null) {
        map.setView(cfg.center, cfg.zoom);
      } else if (cfg.bounds != null) {
        map.fitBounds(cfg.bounds, cfg.boundsOptions);
      }
      if (cfg.whenReady != null) {
        map.whenReady(cfg.whenReady);
      }

      const ctx = createLeafletContext(map);
      setContext(ctx);

      return () => {
        setContext(null);
        map.remove();
        if (leafletDom._leaflet_id !== undefined) {
          delete leafletDom._leaflet_id;
        }
      };
    }, []);

    return (
      <div ref={containerRef} id={id} className={className} style={style}>
        {context ? (
          <LeafletContext.Provider value={context}>
            {children}
          </LeafletContext.Provider>
        ) : (
          placeholder ?? null
        )}
      </div>
    );
  }
);
