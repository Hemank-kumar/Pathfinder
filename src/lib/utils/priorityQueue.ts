/**
 * Binary Min-Heap Priority Queue.
 * Optimized for pathfinding algorithms with numeric priorities.
 */

export interface HeapNode<T> {
  item: T;
  priority: number;
}

export class PriorityQueue<T> {
  private heap: HeapNode<T>[] = [];

  constructor() {}

  /**
   * Insert an element with a given priority.
   */
  push(item: T, priority: number): void {
    const node: HeapNode<T> = { item, priority };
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
      const parentN = Math.floor((n - 1) / 2);
      const parent = this.heap[parentN];
      if (element.priority >= parent.priority) break;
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
      let swap: number | null = null;
      let leftChildPriority = 0;

      if (child1N < length) {
        leftChildPriority = this.heap[child1N].priority;
        if (leftChildPriority < element.priority) {
          swap = child1N;
        }
      }

      if (child2N < length) {
        const rightChildPriority = this.heap[child2N].priority;
        if (
          (swap === null && rightChildPriority < element.priority) ||
          (swap !== null && rightChildPriority < leftChildPriority)
        ) {
          swap = child2N;
        }
      }

      if (swap === null) break;
      this.heap[n] = this.heap[swap];
      this.heap[swap] = element;
      n = swap;
    }
  }
}
