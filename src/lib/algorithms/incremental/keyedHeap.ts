export interface KeyPair {
  k1: number;
  k2: number;
}

export function compareKeys(a1: number, a2: number, b1: number, b2: number): number {
  if (a1 !== b1) return a1 - b1;
  return a2 - b2;
}

/**
 * Indexed binary min-heap keyed by (k1, k2, nodeId) with O(log V) update/remove.
 */
export class KeyedMinHeap {
  private heap: number[] = [];
  private readonly pos: Int32Array;
  private readonly k1: Float64Array;
  private readonly k2: Float64Array;

  constructor(nodeCount: number) {
    this.pos = new Int32Array(nodeCount).fill(-1);
    this.k1 = new Float64Array(nodeCount).fill(Infinity);
    this.k2 = new Float64Array(nodeCount).fill(Infinity);
  }

  public isEmpty(): boolean {
    return this.heap.length === 0;
  }

  public contains(node: number): boolean {
    return this.pos[node] !== -1;
  }

  public topKey(): KeyPair {
    if (this.heap.length === 0) {
      return { k1: Infinity, k2: Infinity };
    }
    const u = this.heap[0];
    return { k1: this.k1[u], k2: this.k2[u] };
  }

  public topNode(): number | undefined {
    return this.heap.length > 0 ? this.heap[0] : undefined;
  }

  public insertOrUpdate(node: number, key1: number, key2: number): void {
    this.k1[node] = key1;
    this.k2[node] = key2;
    const idx = this.pos[node];
    if (idx === -1) {
      const nextIdx = this.heap.length;
      this.heap.push(node);
      this.pos[node] = nextIdx;
      this.bubbleUp(nextIdx);
    } else {
      this.bubbleUp(idx);
      this.sinkDown(this.pos[node]);
    }
  }

  public remove(node: number): void {
    const idx = this.pos[node];
    if (idx === -1) return;
    const last = this.heap.pop()!;
    this.pos[node] = -1;
    if (idx < this.heap.length) {
      this.heap[idx] = last;
      this.pos[last] = idx;
      this.bubbleUp(idx);
      this.sinkDown(this.pos[last]);
    }
  }

  public pop(): { node: number; k1: number; k2: number } | undefined {
    if (this.heap.length === 0) return undefined;
    const min = this.heap[0];
    const res = { node: min, k1: this.k1[min], k2: this.k2[min] };
    const last = this.heap.pop()!;
    this.pos[min] = -1;
    if (this.heap.length > 0) {
      this.heap[0] = last;
      this.pos[last] = 0;
      this.sinkDown(0);
    }
    return res;
  }

  private less(a: number, b: number): boolean {
    if (this.k1[a] !== this.k1[b]) return this.k1[a] < this.k1[b];
    if (this.k2[a] !== this.k2[b]) return this.k2[a] < this.k2[b];
    return a < b;
  }

  private bubbleUp(i: number): void {
    const node = this.heap[i];
    while (i > 0) {
      const p = (i - 1) >> 1;
      const parent = this.heap[p];
      if (!this.less(node, parent)) break;
      this.heap[i] = parent;
      this.pos[parent] = i;
      i = p;
    }
    this.heap[i] = node;
    this.pos[node] = i;
  }

  private sinkDown(i: number): void {
    const len = this.heap.length;
    const node = this.heap[i];
    while (true) {
      const left = i * 2 + 1;
      const right = left + 1;
      let smallest = i;
      if (left < len && this.less(this.heap[left], this.heap[smallest])) {
        smallest = left;
      }
      if (right < len && this.less(this.heap[right], this.heap[smallest])) {
        smallest = right;
      }
      if (smallest === i) break;
      const child = this.heap[smallest];
      this.heap[i] = child;
      this.pos[child] = i;
      i = smallest;
    }
    this.heap[i] = node;
    this.pos[node] = i;
  }
}
