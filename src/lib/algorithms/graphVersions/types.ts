export interface GraphRun {
  // parallel typed arrays, same length = number of events
  edgeIds: Int32Array;       // which edge was explored
  fromNodes: Int32Array;     // node the search expanded from
  toNodes: Int32Array;       // node reached
  kinds: Uint8Array;         // 0 = explored (visited), 1 = frontier/discovered
  // final result
  pathNodes: Int32Array;     // ordered node ids of the final route (empty if none)
  pathEdges: Int32Array;     // ordered edge ids of the final route
  found: boolean;
  visitedNodeCount: number;
  exploredEdgeCount: number;
  distanceMeters: number;
  travelTimeSeconds: number;
  runtimeMs: number;
  mode: 'shortest' | 'fastest';
}

export type GraphCostMode = 'shortest' | 'fastest';

export class EventCollector {
  private capacity: number;
  public count: number = 0;
  public edgeIds: Int32Array;
  public fromNodes: Int32Array;
  public toNodes: Int32Array;
  public kinds: Uint8Array;

  constructor(initialCapacity: number = 1024) {
    this.capacity = Math.max(1024, initialCapacity);
    this.edgeIds = new Int32Array(this.capacity);
    this.fromNodes = new Int32Array(this.capacity);
    this.toNodes = new Int32Array(this.capacity);
    this.kinds = new Uint8Array(this.capacity);
  }

  public record(edgeId: number, fromNode: number, toNode: number, kind: number): void {
    if (this.count >= this.capacity) {
      this.grow();
    }
    this.edgeIds[this.count] = edgeId;
    this.fromNodes[this.count] = fromNode;
    this.toNodes[this.count] = toNode;
    this.kinds[this.count] = kind;
    this.count++;
  }

  private grow(): void {
    this.capacity *= 2;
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
  }

  public finish(): {
    edgeIds: Int32Array;
    fromNodes: Int32Array;
    toNodes: Int32Array;
    kinds: Uint8Array;
  } {
    return {
      edgeIds: this.edgeIds.slice(0, this.count),
      fromNodes: this.fromNodes.slice(0, this.count),
      toNodes: this.toNodes.slice(0, this.count),
      kinds: this.kinds.slice(0, this.count),
    };
  }
}
