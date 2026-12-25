export interface MapBounds {
  south: number;
  west: number;
  north: number;
  east: number;
}

export interface LatLng {
  lat: number;
  lng: number;
}

export type TravelProfile = 'driving' | 'cycling' | 'walking';

export type ThemeMode = 'light' | 'dark' | 'system';

export type JobLifecycleState =
  | 'idle'
  | 'loading'
  | 'building_graph'
  | 'ready'
  | 'computing'
  | 'completed'
  | 'cancelled'
  | 'failed';

export type RecordingLevel = 'none' | 'compact' | 'full';

export type ExplorationDirection = 'forward' | 'reverse' | 'bidirectional';

export type ExplorationMode = 'efficient' | 'deep' | 'full_network';

export type RoutingObjective = 'shortest' | 'fastest' | 'fewest_hops';

export type PlaybackDurationPreset =
  | 'quick_10s'
  | 'normal_30s'
  | 'detailed_60s'
  | 'deep_120s'
  | 'custom'
  | 'unrestricted';

export interface SnapMetadata {
  selectedCoord: LatLng;
  snappedCoord: LatLng;
  distanceMeters: number;
  isFar: boolean;
  streetName?: string;
  highwayType?: string;
  nodeId: number | null;
  edgeId?: number;
  componentId?: number;
}

export interface RoadWay {
  id: number;
  type: string;
  points: [number, number][]; // [lat, lng]
  nodeIds?: number[];
  oneway?: string;
  maxspeed?: number;
  junction?: string;
  access?: string;
  motorVehicle?: string;
  bicycle?: string;
  foot?: string;
  bridge?: boolean;
  tunnel?: boolean;
  name?: string;
}

export type TurnRestrictionKind =
  | 'no_right_turn'
  | 'no_left_turn'
  | 'no_u_turn'
  | 'no_straight_on'
  | 'only_right_turn'
  | 'only_left_turn'
  | 'only_straight_on'
  | 'prohibited';

export interface RawTurnRestriction {
  id: number;
  fromWayId: number;
  viaNodeOsmId: number;
  toWayId: number;
  kind: TurnRestrictionKind;
}
