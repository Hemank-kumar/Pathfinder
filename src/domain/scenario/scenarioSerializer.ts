import {
  ScenarioEventType,
  ScenarioOverlay,
  ScheduledScenarioEvent,
} from './scenarioEngine';

export interface SerializedScenarioJSON {
  version: 2;
  id: string;
  name: string;
  seed: number;
  isSimulated: true;
  closedEdges: number[];
  edgeSpeedMultipliers: Array<[number, number]>;
  edgeCostMultipliers: Array<[number, number]>;
  scheduledEvents: ScheduledScenarioEvent[];
}

const VALID_EVENT_TYPES = new Set<ScenarioEventType>([
  'close_road',
  'reopen_road',
  'congestion',
  'construction',
  'speed_override',
  'cost_multiplier',
]);

export function exportScenarioJSON(overlay: ScenarioOverlay): string {
  const payload: SerializedScenarioJSON = {
    version: 2,
    id: overlay.id,
    name: overlay.name,
    seed: overlay.seed,
    isSimulated: true,
    closedEdges: Array.from(overlay.closedEdges),
    edgeSpeedMultipliers: Array.from(overlay.edgeSpeedMultipliers.entries()),
    edgeCostMultipliers: Array.from(overlay.edgeCostMultipliers.entries()),
    scheduledEvents: overlay.scheduledEvents,
  };
  return JSON.stringify(payload, null, 2);
}

export function parseAndValidateScenarioJSON(
  rawJson: string,
  maxEdgeCount?: number
): { ok: true; overlay: ScenarioOverlay } | { ok: false; error: string } {
  if (!rawJson || rawJson.length > 2_000_000) {
    return { ok: false, error: 'Scenario JSON is empty or exceeds 2 MB limit.' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { ok: false, error: 'Invalid JSON syntax.' };
  }

  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, error: 'Scenario payload must be a JSON object.' };
  }

  const obj = parsed as Record<string, unknown>;
  const id = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim().slice(0, 80) : 'imported-scenario';
  const name =
    typeof obj.name === 'string' && obj.name.trim()
      ? obj.name.trim().slice(0, 120)
      : 'Imported Simulated Scenario';
  const seed = typeof obj.seed === 'number' && Number.isFinite(obj.seed) ? Math.floor(obj.seed) : 0;

  const isEdgeValid = (eid: unknown): eid is number =>
    typeof eid === 'number' &&
    Number.isInteger(eid) &&
    eid >= 0 &&
    (maxEdgeCount === undefined || eid < maxEdgeCount);

  const closedEdges = new Set<number>();
  if (obj.closedEdges !== undefined) {
    if (!Array.isArray(obj.closedEdges) || obj.closedEdges.length > 100_000) {
      return { ok: false, error: 'closedEdges must be an array of edge IDs.' };
    }
    for (const eid of obj.closedEdges) {
      if (!isEdgeValid(eid)) {
        return { ok: false, error: `Invalid closed edge ID: ${String(eid)}` };
      }
      closedEdges.add(eid);
    }
  }

  const edgeSpeedMultipliers = new Map<number, number>();
  if (obj.edgeSpeedMultipliers !== undefined) {
    if (!Array.isArray(obj.edgeSpeedMultipliers) || obj.edgeSpeedMultipliers.length > 100_000) {
      return { ok: false, error: 'edgeSpeedMultipliers must be an array of [edgeId, multiplier] pairs.' };
    }
    for (const pair of obj.edgeSpeedMultipliers) {
      if (!Array.isArray(pair) || pair.length !== 2) {
        return { ok: false, error: 'Malformed edgeSpeedMultipliers entry.' };
      }
      const [eid, mult] = pair;
      if (!isEdgeValid(eid) || typeof mult !== 'number' || !Number.isFinite(mult) || mult <= 0 || mult > 5) {
        return { ok: false, error: `Invalid speed multiplier entry [${String(eid)}, ${String(mult)}].` };
      }
      edgeSpeedMultipliers.set(eid, mult);
    }
  }

  const edgeCostMultipliers = new Map<number, number>();
  if (obj.edgeCostMultipliers !== undefined) {
    if (!Array.isArray(obj.edgeCostMultipliers) || obj.edgeCostMultipliers.length > 100_000) {
      return { ok: false, error: 'edgeCostMultipliers must be an array of [edgeId, multiplier] pairs.' };
    }
    for (const pair of obj.edgeCostMultipliers) {
      if (!Array.isArray(pair) || pair.length !== 2) {
        return { ok: false, error: 'Malformed edgeCostMultipliers entry.' };
      }
      const [eid, mult] = pair;
      if (!isEdgeValid(eid) || typeof mult !== 'number' || !Number.isFinite(mult) || mult <= 0 || mult > 100) {
        return { ok: false, error: `Invalid cost multiplier entry [${String(eid)}, ${String(mult)}].` };
      }
      edgeCostMultipliers.set(eid, mult);
    }
  }

  const scheduledEvents: ScheduledScenarioEvent[] = [];
  if (obj.scheduledEvents !== undefined) {
    if (!Array.isArray(obj.scheduledEvents) || obj.scheduledEvents.length > 500) {
      return { ok: false, error: 'scheduledEvents must be an array of at most 500 events.' };
    }
    for (let i = 0; i < obj.scheduledEvents.length; i++) {
      const ev = obj.scheduledEvents[i] as Record<string, unknown>;
      if (!ev || typeof ev !== 'object') {
        return { ok: false, error: `Invalid scheduled event at index ${i}.` };
      }
      if (typeof ev.type !== 'string' || !VALID_EVENT_TYPES.has(ev.type as ScenarioEventType)) {
        return { ok: false, error: `Invalid event type at index ${i}.` };
      }
      if (typeof ev.atSeconds !== 'number' || !Number.isFinite(ev.atSeconds) || ev.atSeconds < 0) {
        return { ok: false, error: `Invalid atSeconds at index ${i}.` };
      }
      if (!Array.isArray(ev.edgeIds) || !ev.edgeIds.every(isEdgeValid)) {
        return { ok: false, error: `Invalid edgeIds array at event index ${i}.` };
      }
      scheduledEvents.push({
        id: typeof ev.id === 'string' ? ev.id.slice(0, 60) : `ev-${i}`,
        atSeconds: ev.atSeconds,
        type: ev.type as ScenarioEventType,
        edgeIds: [...ev.edgeIds],
        speedMultiplier:
          typeof ev.speedMultiplier === 'number' && Number.isFinite(ev.speedMultiplier)
            ? ev.speedMultiplier
            : undefined,
        costMultiplier:
          typeof ev.costMultiplier === 'number' && Number.isFinite(ev.costMultiplier)
            ? ev.costMultiplier
            : undefined,
        label: typeof ev.label === 'string' ? ev.label.slice(0, 120) : undefined,
      });
    }
  }

  return {
    ok: true,
    overlay: {
      id,
      name,
      seed,
      isSimulated: true,
      closedEdges,
      edgeSpeedMultipliers,
      edgeCostMultipliers,
      scheduledEvents,
    },
  };
}
