/**
 * Binary Min-Heap Priority Queue.
 * Optimized for pathfinding algorithms with numeric priorities and optional tie-breaking.
 */

export interface HeapNode<T> {
  item: T;
  priority: number;
  tieBreak: number;
}

export type PriorityComparator<T> = (a: HeapNode<T>, b: HeapNode<T>) => number;

export class PriorityQueue<T> {
  private heap: HeapNode<T>[] = [];
  private readonly compare: PriorityComparator<T>;

  constructor(compare: PriorityComparator<T> = (a, b) => a.priority - b.priority) {
    this.compare = compare;
  }

  /**
   * Insert an element with a primary priority and optional secondary tie-break score.
   */
  push(item: T, priority: number, tieBreak: number = 0): void {
    const node: HeapNode<T> = { item, priority, tieBreak };
    this.heap.push(node);
    this.bubbleUp(this.heap.length - 1);
  }

  /**
   * Remove and return the element with the lowest priority value.
   */
  pop(): T | undefined {
    if (this.heap.length === 0) return undefined;
    const min = this.heap[0].item;
    const end = this.heap.pop();
    if (this.heap.length > 0 && end !== undefined) {
      this.heap[0] = end;
      this.sinkDown(0);
    }
    return min;
  }

  /**
   * Return the element with the lowest priority value without removing it.
   */
  peek(): T | undefined {
    return this.heap.length > 0 ? this.heap[0].item : undefined;
  }

  /**
   * Return the lowest priority number in the heap.
   */
  peekPriority(): number | undefined {
    return this.heap.length > 0 ? this.heap[0].priority : undefined;
  }

  /**
   * Check if the queue is empty.
   */
  isEmpty(): boolean {
    return this.heap.length === 0;
  }

  /**
   * Return the number of elements in the queue.
   */
  size(): number {
    return this.heap.length;
  }

  /**
   * Clear all items from the queue.
   */
  clear(): void {
    this.heap = [];
  }

  private bubbleUp(n: number): void {
    const element = this.heap[n];
    while (n > 0) {
      const parentN = (n - 1) >> 1;
      const parent = this.heap[parentN];
      if (this.compare(element, parent) >= 0) break;
      this.heap[parentN] = element;
      this.heap[n] = parent;
      n = parentN;
    }
  }

  private sinkDown(n: number): void {
    const length = this.heap.length;
    const element = this.heap[n];

    while (true) {
      const child2N = (n + 1) * 2;
      const child1N = child2N - 1;
      let swap = -1;

      if (child1N < length && this.compare(this.heap[child1N], element) < 0) {
        swap = child1N;
      }

      if (child2N < length) {
        const cmpTarget = swap === -1 ? element : this.heap[swap];
        if (this.compare(this.heap[child2N], cmpTarget) < 0) {
          swap = child2N;
        }
      }

      if (swap === -1) break;
      this.heap[n] = this.heap[swap];
      this.heap[swap] = element;
      n = swap;
    }
  }
}
