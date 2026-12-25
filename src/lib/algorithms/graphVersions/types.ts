import { ExplorationDirection, ExplorationMode, RecordingLevel, TravelProfile } from '@/domain/types';

export interface AlternativeRoute {
  pathNodes: Int32Array;
  pathEdges: Int32Array;
  distanceMeters: number;
  travelTimeSeconds: number;
  totalCost?: number;
  percentDiff?: number;
  sharedEdgeOverlapPercent?: number;
  selectionKind?: 'exact_k_shortest' | 'diversity_filtered';
}

export interface CandidateRouteSnapshot {
  eventIndex: number;
  cost: number;
  distanceMeters: number;
  travelTimeSeconds: number;
  pathNodes: number[];
  pathEdges: number[];
  meetNode?: number;
  isOptimalProof?: boolean;
}

export interface MeetingEventSnapshot {
  eventIndex: number;
  nodeId: number;
  edgeId: number;
  cost: number;
  improved: boolean;
}

export interface GraphSearchOptions {
  explorationMode?: ExplorationMode;
  extendedExplorationPercent?: number;
  balancedBidirectional?: boolean;
  alternativeCount?: number;
  diversityFilter?: boolean;
}

export interface GraphRun {
  // parallel typed arrays, same length = number of events
  edgeIds: Int32Array;       // which edge was explored
  fromNodes: Int32Array;     // node the search expanded from
  toNodes: Int32Array;       // node reached
  kinds: Uint8Array;         // 0 = explored (visited), 1 = frontier/discovered
  edgeFractions?: Float32Array; // 0..1 fraction along edge geometry reached per event
  directions?: Uint8Array;   // 0 = forward (Start -> End), 1 = reverse (End -> Start)
  gCosts?: Float32Array;     // accumulated cost g at event recording time
  fCosts?: Float32Array;     // heuristic/total priority f at event recording time
  // final result
  pathNodes: Int32Array;     // ordered node ids of the final route (Start -> End)
  pathEdges: Int32Array;     // ordered edge ids of the final route (Start -> End)
  alternativePaths?: AlternativeRoute[];
  alternativesRuntimeMs?: number;
  alternativesMode?: 'exact_k_shortest' | 'diversity_filtered';
  found: boolean;
  visitedNodeCount: number;
  exploredEdgeCount: number;
  distanceMeters: number;
  travelTimeSeconds: number;
  runtimeMs: number;
  mode: 'shortest' | 'fastest';
  profile?: TravelProfile;
  recordingLevel?: RecordingLevel;
  truncatedEvents?: boolean;
  explorationDirection?: ExplorationDirection;
  explorationMode?: ExplorationMode;
  algorithmId?: string;
  meetingNode?: number;
  meetingEdge?: number;
  reachableNodeCount?: number;
  reachableEdgeCount?: number;
  networkCoveragePercent?: number;
  forwardExploredCount?: number;
  reverseExploredCount?: number;
  optimalEstablishedAtEvent?: number;
  extendedExplorationStartEvent?: number;
  candidateRoutes?: CandidateRouteSnapshot[];
  meetingEvents?: MeetingEventSnapshot[];
}

export type GraphCostMode = 'shortest' | 'fastest';

const MAX_COMPACT_EVENTS = 150_000;
const MAX_FULL_EVENTS = 1_000_000;

export class EventCollector {
  private capacity: number;
  private readonly level: RecordingLevel;
  private readonly maxEvents: number;
  public count: number = 0;
  public truncated: boolean = false;
  public edgeIds: Int32Array;
  public fromNodes: Int32Array;
  public toNodes: Int32Array;
  public kinds: Uint8Array;
  public edgeFractions: Float32Array;
  public directions: Uint8Array;
  public gCosts: Float32Array;
  public fCosts: Float32Array;

  constructor(
    initialCapacity: number = 1024,
    level: RecordingLevel = 'full'
  ) {
    this.level = level;
    this.maxEvents =
      level === 'none'
        ? 0
        : level === 'compact'
        ? MAX_COMPACT_EVENTS
        : MAX_FULL_EVENTS;
    this.capacity = level === 'none' ? 0 : Math.max(1024, Math.min(initialCapacity, this.maxEvents));
    this.edgeIds = new Int32Array(this.capacity);
    this.fromNodes = new Int32Array(this.capacity);
    this.toNodes = new Int32Array(this.capacity);
    this.kinds = new Uint8Array(this.capacity);
    this.edgeFractions = new Float32Array(this.capacity);
    this.directions = new Uint8Array(this.capacity);
    this.gCosts = new Float32Array(this.capacity);
    this.fCosts = new Float32Array(this.capacity);
  }

  public record(
    edgeId: number,
    fromNode: number,
    toNode: number,
    kind: number,
    fraction: number = 1.0,
    direction: number = 0,
    gCost: number = 0,
    fCost: number = 0
  ): void {
    if (this.level === 'none') return;
    // In compact mode, record only settled edges (kind === 0) to halve event volume
    if (this.level === 'compact' && kind !== 0) return;

    if (this.count >= this.maxEvents) {
      this.truncated = true;
      return;
    }

    if (this.count >= this.capacity) {
      this.grow();
    }
    this.edgeIds[this.count] = edgeId;
    this.fromNodes[this.count] = fromNode;
    this.toNodes[this.count] = toNode;
    this.kinds[this.count] = kind;
    this.edgeFractions[this.count] = Math.max(0, Math.min(1, fraction));
    this.directions[this.count] = direction === 1 ? 1 : 0;
    this.gCosts[this.count] = Number.isFinite(gCost) ? gCost : 0;
    this.fCosts[this.count] = Number.isFinite(fCost) ? fCost : 0;
    this.count++;
  }

  private grow(): void {
    const nextCap = Math.min(this.maxEvents, Math.max(1024, this.capacity * 2));
    if (nextCap <= this.capacity) return;
    this.capacity = nextCap;

    const newEdgeIds = new Int32Array(this.capacity);
    newEdgeIds.set(this.edgeIds);
    this.edgeIds = newEdgeIds;

    const newFromNodes = new Int32Array(this.capacity);
    newFromNodes.set(this.fromNodes);
    this.fromNodes = newFromNodes;

    const newToNodes = new Int32Array(this.capacity);
    newToNodes.set(this.toNodes);
    this.toNodes = newToNodes;

    const newKinds = new Uint8Array(this.capacity);
    newKinds.set(this.kinds);
    this.kinds = newKinds;

    const newFractions = new Float32Array(this.capacity);
    newFractions.set(this.edgeFractions);
    this.edgeFractions = newFractions;

    const newDirs = new Uint8Array(this.capacity);
    newDirs.set(this.directions);
    this.directions = newDirs;

    const newGCosts = new Float32Array(this.capacity);
    newGCosts.set(this.gCosts);
    this.gCosts = newGCosts;

    const newFCosts = new Float32Array(this.capacity);
    newFCosts.set(this.fCosts);
    this.fCosts = newFCosts;
  }

  public finish(): {
    edgeIds: Int32Array;
    fromNodes: Int32Array;
    toNodes: Int32Array;
    kinds: Uint8Array;
    edgeFractions: Float32Array;
    directions: Uint8Array;
    gCosts: Float32Array;
    fCosts: Float32Array;
    recordingLevel: RecordingLevel;
    truncatedEvents: boolean;
  } {
    if (this.level === 'none') {
      return {
        edgeIds: new Int32Array(0),
        fromNodes: new Int32Array(0),
        toNodes: new Int32Array(0),
        kinds: new Uint8Array(0),
        edgeFractions: new Float32Array(0),
        directions: new Uint8Array(0),
        gCosts: new Float32Array(0),
        fCosts: new Float32Array(0),
        recordingLevel: this.level,
        truncatedEvents: false,
      };
    }

    return {
      edgeIds: this.edgeIds.slice(0, this.count),
      fromNodes: this.fromNodes.slice(0, this.count),
      toNodes: this.toNodes.slice(0, this.count),
      kinds: this.kinds.slice(0, this.count),
      edgeFractions: this.edgeFractions.slice(0, this.count),
      directions: this.directions.slice(0, this.count),
      gCosts: this.gCosts.slice(0, this.count),
      fCosts: this.fCosts.slice(0, this.count),
      recordingLevel: this.level,
      truncatedEvents: this.truncated,
    };
  }
}
