import { describe, it, expect } from 'vitest';
import { PriorityQueue } from '@/lib/utils/priorityQueue';

describe('PriorityQueue (Min-Heap)', () => {
  it('should push elements and pop them in ascending priority order', () => {
    const pq = new PriorityQueue<string>();
    pq.push('C', 30);
    pq.push('A', 10);
    pq.push('D', 40);
    pq.push('B', 20);

    expect(pq.size()).toBe(4);
    expect(pq.peek()).toBe('A');
    expect(pq.peekPriority()).toBe(10);

    expect(pq.pop()).toBe('A');
    expect(pq.pop()).toBe('B');
    expect(pq.pop()).toBe('C');
    expect(pq.pop()).toBe('D');
    expect(pq.isEmpty()).toBe(true);
    expect(pq.pop()).toBeUndefined();
  });

  it('should handle floating-point priorities and tie values correctly', () => {
    const pq = new PriorityQueue<number>();
    pq.push(1, 1.414);
    pq.push(2, 1.0);
    pq.push(3, 1.414);
    pq.push(4, 0.5);

    expect(pq.pop()).toBe(4);
    expect(pq.pop()).toBe(2);
    const next1 = pq.pop();
    const next2 = pq.pop();
    expect([1, 3]).toContain(next1);
    expect([1, 3]).toContain(next2);
    expect(pq.isEmpty()).toBe(true);
  });

  it('should maintain order for large random insertions', () => {
    const pq = new PriorityQueue<number>();
    const count = 500;
    const values: number[] = [];

    for (let i = 0; i < count; i++) {
      const priority = Math.random() * 1000;
      values.push(priority);
      pq.push(i, priority);
    }

    values.sort((a, b) => a - b);
    let prevPriority = -Infinity;

    for (let i = 0; i < count; i++) {
      const p = pq.peekPriority()!;
      expect(p).toBeGreaterThanOrEqual(prevPriority);
      prevPriority = p;
      pq.pop();
    }

    expect(pq.isEmpty()).toBe(true);
  });
});
