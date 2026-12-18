import { describe, expect, it } from 'vitest';
import { SeededRng } from '../core/index.ts';

describe('SeededRng', () => {
  it('produces identical sequences for the same seed', () => {
    const a = new SeededRng(12345);
    const b = new SeededRng(12345);
    const seqA = Array.from({ length: 20 }, () => a.next());
    const seqB = Array.from({ length: 20 }, () => b.next());
    expect(seqA).toEqual(seqB);
  });

  it('produces different sequences for different seeds', () => {
    const a = new SeededRng(1);
    const b = new SeededRng(2);
    expect(a.next()).not.toEqual(b.next());
  });

  it('bounds int(min, max) inclusively', () => {
    const rng = new SeededRng(999);
    for (let i = 0; i < 500; i++) {
      const val = rng.int(5, 12);
      expect(val).toBeGreaterThanOrEqual(5);
      expect(val).toBeLessThanOrEqual(12);
    }
    expect(rng.int(7, 7)).toBe(7);
  });

  it('handles chance edges and snapshot/restore', () => {
    const rng = new SeededRng(42);
    expect(rng.chance(0)).toBe(false);
    expect(rng.chance(1)).toBe(true);
    const saved = rng.getState();
    const expected = [rng.next(), rng.next(), rng.next()];
    rng.setState(saved);
    expect([rng.next(), rng.next(), rng.next()]).toEqual(expected);
  });
});
