import { NextRequest, NextResponse } from 'next/server';

interface RoadWay {
  id: number;
  type: string;
  points: [number, number][]; // [lat, lng]
  nodeIds?: number[];
  oneway?: string;
  maxspeed?: number;
  junction?: string;
}

// In-memory cache for road requests (1 hour TTL)
interface CacheEntry {
  timestamp: number;
  data: RoadWay[];
}

const roadCache = new Map<string, CacheEntry>();
const CACHE_TTL_MS = 60 * 60 * 1000;

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);

  const south = parseFloat(searchParams.get('south') || '');
  const west = parseFloat(searchParams.get('west') || '');
  const north = parseFloat(searchParams.get('north') || '');
  const east = parseFloat(searchParams.get('east') || '');

  if (isNaN(south) || isNaN(west) || isNaN(north) || isNaN(east)) {
    return NextResponse.json(
      { error: 'Missing or invalid bounding box coordinates (south, west, north, east).' },
      { status: 400 }
    );
  }

  // Enforce bounding box sanity
  const latSpan = Math.abs(north - south);
  const lngSpan = Math.abs(east - west);

  if (latSpan <= 0.0001 || lngSpan <= 0.0001) {
    return NextResponse.json(
      { error: 'Bounding box is too small. Please select a larger region.' },
      { status: 400 }
    );
  }

  if (latSpan > 0.065 || lngSpan > 0.09) {
    return NextResponse.json(
      { error: 'Selected area is too large (max ~7 km x 7 km). Please select a smaller region.' },
      { status: 400 }
    );
  }

  // Cache key rounded to 4 decimals (~11m resolution)
  const cacheKey = `${south.toFixed(4)},${west.toFixed(4)},${north.toFixed(4)},${east.toFixed(4)}`;
  const cached = roadCache.get(cacheKey);

  if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
    return NextResponse.json({
      success: true,
      cached: true,
      count: cached.data.length,
      roads: cached.data,
    });
  }

  let xml = ''; // Will be populated from OSM or Overpass

  // 1. Fetch directly from official OpenStreetMap 0.6 Map API (robust, keyless, global)
  // OSM map API bbox parameter order: min_lon, min_lat, max_lon, max_lat
  const osmUrl = `https://api.openstreetmap.org/api/0.6/map?bbox=${west},${south},${east},${north}`;

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 30000);

    const response = await fetch(osmUrl, {
      method: 'GET',
      headers: {
        'User-Agent': 'CityPathfindingSimulator/1.0 (https://github.com/pathfinder; contact@example.com)',
        'Accept': 'application/xml, text/xml, */*',
      },
      signal: controller.signal,
    });

    clearTimeout(timeoutId);

    if (response.ok) {
      xml = await response.text();
    } else {
      const errText = await response.text().catch(() => '');

      // If dense area exceeded OSM 50k raw element limit, fallback to Overpass highway-only query
      if (errText.includes('too many nodes') || response.status === 400) {
        const overpassQuery = `[out:xml][timeout:30];(way["highway"](${south},${west},${north},${east}););(._;<;);out body;`;
        const overpassEndpoints = [
          'https://overpass-api.de/api/interpreter',
          'https://overpass.kumi.systems/api/interpreter',
          'https://overpass.openstreetmap.ru/api/interpreter',
        ];

        let overpassXml: string | null = null;
        for (const endpoint of overpassEndpoints) {
          try {
            const opCtrl = new AbortController();
            const opTimeout = setTimeout(() => opCtrl.abort(), 30000);
            const opRes = await fetch(endpoint, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/x-www-form-urlencoded',
                'User-Agent': 'CityPathfindingSimulator/1.0',
              },
              body: `data=${encodeURIComponent(overpassQuery)}`,
              signal: opCtrl.signal,
            });
            clearTimeout(opTimeout);
            if (opRes.ok) {
              overpassXml = await opRes.text();
              break;
            }
          } catch {
            // try next endpoint
          }
        }

        if (overpassXml) {
          xml = overpassXml;
        } else {
          return NextResponse.json(
            { error: 'Selected area is too dense for direct OSM. Try selecting fewer blocks.' },
            { status: 400 }
          );
        }
      } else if (response.status === 429) {
        return NextResponse.json(
          { error: 'OpenStreetMap rate limit reached. Please wait a few seconds and try again.' },
          { status: 429 }
        );
      } else {
        return NextResponse.json(
          { error: `OpenStreetMap server error: ${response.statusText}` },
          { status: response.status }
        );
      }
    }
    // xml is now populated (either from OSM direct or Overpass fallback)

    // Fast parsing: collect nodes
    const nodeMap = new Map<string, [number, number]>();
    const nodeRegex = /<node id="(\d+)"[^>]*lat="([^"]+)"[^>]*lon="([^"]+)"/g;
    let match: RegExpExecArray | null;

    while ((match = nodeRegex.exec(xml)) !== null) {
      nodeMap.set(match[1], [parseFloat(match[2]), parseFloat(match[3])]);
    }

    // Parse highway ways
    const roads: RoadWay[] = [];
    const wayRegex = /<way id="(\d+)"[\s\S]*?<\/way>/g;

    while ((match = wayRegex.exec(xml)) !== null) {
      const wayXml = match[0];
      const highwayMatch = wayXml.match(/<tag k="highway" v="([^"]+)"/);
      if (!highwayMatch) continue;

      const highwayType = highwayMatch[1];
      // Filter out non-navigable construction/abandoned roads
      if (['proposed', 'abandoned', 'construction'].includes(highwayType)) continue;

      const onewayMatch = wayXml.match(/<tag k="oneway" v="([^"]+)"/);
      const oneway = onewayMatch ? onewayMatch[1] : undefined;

      const junctionMatch = wayXml.match(/<tag k="junction" v="([^"]+)"/);
      const junction = junctionMatch ? junctionMatch[1] : undefined;

      const maxspeedMatch = wayXml.match(/<tag k="maxspeed" v="([^"]+)"/);
      let maxspeed: number | undefined = undefined;
      if (maxspeedMatch) {
        const valStr = maxspeedMatch[1].toLowerCase().trim();
        const num = parseFloat(valStr);
        if (!isNaN(num)) {
          if (valStr.includes('mph')) {
            maxspeed = Math.round(num * 1.60934);
          } else {
            maxspeed = Math.round(num);
          }
        }
      }

      const ndRegex = /<nd ref="(\d+)"/g;
      let ndMatch: RegExpExecArray | null;
      const points: [number, number][] = [];
      const nodeIds: number[] = [];

      while ((ndMatch = ndRegex.exec(wayXml)) !== null) {
        const nodeId = parseInt(ndMatch[1], 10);
        const pt = nodeMap.get(ndMatch[1]);
        if (pt) {
          points.push(pt);
          nodeIds.push(nodeId);
        }
      }

      if (points.length >= 2) {
        roads.push({
          id: parseInt(match[1], 10),
          type: highwayType,
          points,
          nodeIds,
          oneway,
          maxspeed,
          junction,
        });
      }
    }

    // Cache the result
    roadCache.set(cacheKey, {
      timestamp: Date.now(),
      data: roads,
    });

    return NextResponse.json({
      success: true,
      count: roads.length,
      roads,
    });
  } catch (err: unknown) {
    const isAbort = (err as { name?: string })?.name === 'AbortError';
    return NextResponse.json(
      {
        error: isAbort
          ? 'Road network request timed out. Please select a slightly smaller area.'
          : 'Failed to download road network from OpenStreetMap.',
      },
      { status: 504 }
    );
  }
}
