import { MapBounds, RawTurnRestriction, RoadWay } from '@/domain/types';

export interface BundledDataset {
  id: string;
  name: string;
  description: string;
  bounds: MapBounds;
  center: [number, number];
  zoom: number;
  roads: RoadWay[];
  turnRestrictions: RawTurnRestriction[];
}

function generateParisExtract(): {
  roads: RoadWay[];
  turnRestrictions: RawTurnRestriction[];
  bounds: MapBounds;
} {
  const south = 48.852;
  const north = 48.862;
  const west = 2.344;
  const east = 2.360;

  const rows = 9;
  const cols = 9;
  const roads: RoadWay[] = [];
  let wayId = 1000;

  // Horizontal avenues & residential streets
  for (let r = 0; r < rows; r++) {
    const lat = south + (r / (rows - 1)) * (north - south);
    const points: [number, number][] = [];
    const nodeIds: number[] = [];
    for (let c = 0; c < cols; c++) {
      const lng = west + (c / (cols - 1)) * (east - west);
      points.push([lat, lng]);
      nodeIds.push(10000 + r * cols + c);
    }
    const isAvenue = r === 4;
    const isOneWay = r === 2 || r === 6;
    roads.push({
      id: wayId++,
      type: isAvenue ? 'primary' : r % 2 === 0 ? 'secondary' : 'residential',
      name: isAvenue ? 'Rue de Rivoli (Bundled)' : `Rue Est-Ouest ${r + 1}`,
      oneway: isOneWay ? (r === 2 ? 'yes' : '-1') : undefined,
      maxspeed: isAvenue ? 50 : 30,
      points,
      nodeIds,
    });
  }

  // Vertical streets
  for (let c = 0; c < cols; c++) {
    const lng = west + (c / (cols - 1)) * (east - west);
    const points: [number, number][] = [];
    const nodeIds: number[] = [];
    for (let r = 0; r < rows; r++) {
      const lat = south + (r / (rows - 1)) * (north - south);
      points.push([lat, lng]);
      nodeIds.push(10000 + r * cols + c);
    }
    const isBoulevard = c === 4;
    roads.push({
      id: wayId++,
      type: isBoulevard ? 'primary' : 'residential',
      name: isBoulevard ? 'Boulevard de Sébastopol (Bundled)' : `Rue Nord-Sud ${c + 1}`,
      maxspeed: isBoulevard ? 60 : 30,
      points,
      nodeIds,
    });
  }

  // Pedestrian diagonal shortcut across central park (walking/cycling only)
  roads.push({
    id: wayId++,
    type: 'footway',
    name: 'Allée Piétonne du Parc',
    points: [
      [south + (2 / 8) * (north - south), west + (2 / 8) * (east - west)],
      [south + (4 / 8) * (north - south), west + (4 / 8) * (east - west)],
      [south + (6 / 8) * (north - south), west + (6 / 8) * (east - west)],
    ],
    nodeIds: [10000 + 2 * cols + 2, 10000 + 4 * cols + 4, 10000 + 6 * cols + 6],
  });

  // Disconnected small island network to demonstrate multi-component preservation
  roads.push({
    id: wayId++,
    type: 'pedestrian',
    name: 'Île Isolée (Component 2)',
    points: [
      [south + 0.0004, west + 0.0004],
      [south + 0.0008, west + 0.0009],
    ],
    nodeIds: [90001, 90002],
  });

  return {
    roads,
    turnRestrictions: [],
    bounds: { south, west, north, east },
  };
}

function generateTurnDistrict(): {
  roads: RoadWay[];
  turnRestrictions: RawTurnRestriction[];
  bounds: MapBounds;
} {
  const south = 40.754;
  const north = 40.762;
  const west = -73.991;
  const east = -73.980;

  const roads: RoadWay[] = [
    {
      id: 2001,
      type: 'primary',
      name: 'West 42nd St',
      maxspeed: 50,
      points: [
        [40.756, -73.990],
        [40.756, -73.986],
        [40.756, -73.982],
      ],
      nodeIds: [501, 502, 503],
    },
    {
      id: 2002,
      type: 'primary',
      name: '7th Avenue',
      maxspeed: 50,
      points: [
        [40.755, -73.986],
        [40.756, -73.986],
        [40.758, -73.986],
        [40.760, -73.986],
      ],
      nodeIds: [504, 502, 505, 506],
    },
    {
      id: 2003,
      type: 'secondary',
      name: 'West 44th St',
      maxspeed: 35,
      points: [
        [40.758, -73.990],
        [40.758, -73.986],
        [40.758, -73.982],
      ],
      nodeIds: [507, 505, 508],
    },
    {
      id: 2004,
      type: 'secondary',
      name: 'Broadway',
      maxspeed: 45,
      points: [
        [40.756, -73.982],
        [40.758, -73.982],
        [40.760, -73.982],
      ],
      nodeIds: [503, 508, 509],
    },
    {
      id: 2005,
      type: 'residential',
      name: '8th Ave Connector',
      maxspeed: 30,
      points: [
        [40.756, -73.990],
        [40.758, -73.990],
        [40.760, -73.990],
      ],
      nodeIds: [501, 507, 510],
    },
    {
      id: 2006,
      type: 'residential',
      name: 'West 46th St',
      maxspeed: 30,
      points: [
        [40.760, -73.990],
        [40.760, -73.986],
        [40.760, -73.982],
      ],
      nodeIds: [510, 506, 509],
    },
    {
      id: 2007,
      type: 'cycleway',
      name: 'Midtown Protected Bike Lane',
      points: [
        [40.756, -73.986],
        [40.758, -73.982],
      ],
      nodeIds: [502, 508],
    },
  ];

  // No right turn from West 42nd St (2001) onto 7th Ave (2002) at node 502
  const turnRestrictions: RawTurnRestriction[] = [
    {
      id: 8001,
      fromWayId: 2001,
      viaNodeOsmId: 502,
      toWayId: 2002,
      kind: 'no_left_turn',
    },
  ];

  return {
    roads,
    turnRestrictions,
    bounds: { south, west, north, east },
  };
}

const paris = generateParisExtract();
const turnDistrict = generateTurnDistrict();

export const BUNDLED_DATASETS: BundledDataset[] = [
  {
    id: 'bundled-paris-grid',
    name: 'Paris Center Extract (Offline)',
    description:
      '9×9 avenue and residential grid with one-ways, pedestrian shortcuts, and a disconnected island component.',
    bounds: paris.bounds,
    center: [48.857, 2.352],
    zoom: 15,
    roads: paris.roads,
    turnRestrictions: paris.turnRestrictions,
  },
  {
    id: 'bundled-midtown-turns',
    name: 'Midtown Turn-Restriction Grid (Offline)',
    description:
      'Compact Manhattan-style block network featuring turn restrictions, mixed speed limits, and cycleways.',
    bounds: turnDistrict.bounds,
    center: [40.758, -73.986],
    zoom: 16,
    roads: turnDistrict.roads,
    turnRestrictions: turnDistrict.turnRestrictions,
  },
];
