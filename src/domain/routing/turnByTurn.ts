import { TravelProfile } from '@/domain/types';
import { RoadGraph, getEdgeSpeedForProfile } from '@/lib/data/buildGraph';

export type TurnManeuver =
  | 'depart'
  | 'straight'
  | 'slight_left'
  | 'left'
  | 'sharp_left'
  | 'slight_right'
  | 'right'
  | 'sharp_right'
  | 'uturn'
  | 'arrive';

export interface TurnInstruction {
  index: number;
  maneuver: TurnManeuver;
  text: string;
  streetName: string;
  distanceMeters: number;
  durationSeconds: number;
  bearing?: string;
  turnAngleDeg?: number;
}

const COMPASS_POINTS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const;

/**
 * Computes clockwise geographic heading in degrees [0, 360) where 0 = North, 90 = East.
 */
export function computeHeadingDeg(
  fromLat: number,
  fromLng: number,
  toLat: number,
  toLng: number
): number {
  const meanLatRad = (((fromLat + toLat) / 2) * Math.PI) / 180;
  const north = toLat - fromLat;
  const east = (toLng - fromLng) * Math.cos(meanLatRad);
  if (Math.abs(north) < 1e-12 && Math.abs(east) < 1e-12) return 0;
  const deg = (Math.atan2(east, north) * 180) / Math.PI;
  return (deg + 360) % 360;
}

export function headingToCompass(headingDeg: number): string {
  const idx = Math.round(((headingDeg % 360) / 45)) % 8;
  return COMPASS_POINTS[idx];
}

export function normalizeSignedAngleDeg(deg: number): number {
  let d = ((deg + 180) % 360 + 360) % 360 - 180;
  if (d === -180) d = 180;
  return d;
}

function classifyTurn(turnAngleDeg: number): TurnManeuver {
  const absAngle = Math.abs(turnAngleDeg);
  if (absAngle < 20) return 'straight';
  if (absAngle >= 165) return 'uturn';
  if (turnAngleDeg > 0) {
    if (absAngle < 45) return 'slight_right';
    if (absAngle < 135) return 'right';
    return 'sharp_right';
  }
  if (absAngle < 45) return 'slight_left';
  if (absAngle < 135) return 'left';
  return 'sharp_left';
}

function formatManeuverPhrase(maneuver: TurnManeuver, nextStreet: string): string {
  switch (maneuver) {
    case 'straight':
      return `Continue onto ${nextStreet}`;
    case 'slight_left':
      return `Bear left onto ${nextStreet}`;
    case 'left':
      return `Turn left onto ${nextStreet}`;
    case 'sharp_left':
      return `Sharp left onto ${nextStreet}`;
    case 'slight_right':
      return `Bear right onto ${nextStreet}`;
    case 'right':
      return `Turn right onto ${nextStreet}`;
    case 'sharp_right':
      return `Sharp right onto ${nextStreet}`;
    case 'uturn':
      return `Make a U-turn onto ${nextStreet}`;
    default:
      return `Continue onto ${nextStreet}`;
  }
}

function getEdgeEndTangents(
  graph: RoadGraph,
  edgeId: number
): { entryHeading: number; exitHeading: number } {
  const geom = graph.edgeGeometries[edgeId];
  if (geom && geom.length >= 2) {
    const entryHeading = computeHeadingDeg(
      geom[0][0],
      geom[0][1],
      geom[1][0],
      geom[1][1]
    );
    const n = geom.length;
    const exitHeading = computeHeadingDeg(
      geom[n - 2][0],
      geom[n - 2][1],
      geom[n - 1][0],
      geom[n - 1][1]
    );
    return { entryHeading, exitHeading };
  }

  const u = graph.edgeFrom[edgeId];
  const v = graph.edgeTo[edgeId];
  const heading = computeHeadingDeg(
    graph.nodeLats[u],
    graph.nodeLngs[u],
    graph.nodeLats[v],
    graph.nodeLngs[v]
  );
  return { entryHeading: heading, exitHeading: heading };
}

/**
 * Generates ordered turn-by-turn navigation steps from a RoadGraph path.
 */
export function generateTurnByTurnInstructions(
  graph: RoadGraph,
  pathEdges: Int32Array | number[],
  profile: TravelProfile = 'driving'
): TurnInstruction[] {
  if (!graph || pathEdges.length === 0) return [];

  const getStreetName = (eid: number): string => {
    const raw = graph.edgeNames?.[eid]?.trim();
    return raw && raw.length > 0 ? raw : 'Unnamed street';
  };

  const getEdgeTiming = (eid: number): { dist: number; dur: number } => {
    const dist = Number.isFinite(graph.edgeLengths[eid]) ? graph.edgeLengths[eid] : 0;
    const spd =
      graph.edgeHighwayCodes && graph.edgeHighwayCodes.length === graph.edgeCount
        ? getEdgeSpeedForProfile(graph, eid, profile)
        : graph.edgeSpeeds[eid];
    const dur = spd > 0 ? dist / spd : 0;
    return { dist, dur };
  };

  const instructions: TurnInstruction[] = [];
  const firstEdge = pathEdges[0];
  const firstTangents = getEdgeEndTangents(graph, firstEdge);
  const firstBearing = headingToCompass(firstTangents.entryHeading);
  const firstName = getStreetName(firstEdge);
  const firstTiming = getEdgeTiming(firstEdge);

  let currentStep: TurnInstruction = {
    index: 1,
    maneuver: 'depart',
    bearing: firstBearing,
    streetName: firstName,
    text: `Head ${firstBearing} on ${firstName}`,
    distanceMeters: firstTiming.dist,
    durationSeconds: firstTiming.dur,
  };

  let prevExitHeading = firstTangents.exitHeading;
  let prevRawName = graph.edgeNames?.[firstEdge]?.trim() || '';

  for (let i = 1; i < pathEdges.length; i++) {
    const eid = pathEdges[i];
    const tangents = getEdgeEndTangents(graph, eid);
    const rawName = graph.edgeNames?.[eid]?.trim() || '';
    const streetName = rawName.length > 0 ? rawName : 'Unnamed street';
    const { dist, dur } = getEdgeTiming(eid);

    const turnAngle = normalizeSignedAngleDeg(tangents.entryHeading - prevExitHeading);
    const maneuver = classifyTurn(turnAngle);

    const sameNamedRoad = rawName.length > 0 && rawName === prevRawName && Math.abs(turnAngle) < 45;
    const trivialUnnamedContinuation =
      rawName.length === 0 && prevRawName.length === 0 && maneuver === 'straight';

    if (sameNamedRoad || trivialUnnamedContinuation) {
      currentStep.distanceMeters += dist;
      currentStep.durationSeconds += dur;
    } else {
      instructions.push(currentStep);
      currentStep = {
        index: instructions.length + 1,
        maneuver,
        streetName,
        text: formatManeuverPhrase(maneuver, streetName),
        distanceMeters: dist,
        durationSeconds: dur,
        turnAngleDeg: Math.round(turnAngle),
      };
    }

    prevExitHeading = tangents.exitHeading;
    prevRawName = rawName;
  }

  instructions.push(currentStep);
  instructions.push({
    index: instructions.length + 1,
    maneuver: 'arrive',
    streetName: currentStep.streetName,
    text: 'Arrive at destination',
    distanceMeters: 0,
    durationSeconds: 0,
  });

  return instructions;
}
