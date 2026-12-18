import { describe, expect, it } from 'vitest';
import { KVStateMachine, formatCommand } from '../core/index.ts';

describe('KVStateMachine', () => {
  it('supports SET, DEL, CAS, and NOOP operations', () => {
    const sm = new KVStateMachine();

    const r1 = sm.apply('c1', { type: 'SET', key: 'alpha', value: '1' });
    expect(r1.applied).toBe(true);
    expect(sm.snapshot()).toEqual({ alpha: '1' });

    const r2 = sm.apply('c2', { type: 'CAS', key: 'alpha', expected: 'wrong', value: '2' });
    expect(r2.applied).toBe(false);
    expect(sm.snapshot()).toEqual({ alpha: '1' });

    const r3 = sm.apply('c3', { type: 'CAS', key: 'alpha', expected: '1', value: '2' });
    expect(r3.applied).toBe(true);
    expect(sm.snapshot()).toEqual({ alpha: '2' });

    const r4 = sm.apply('c4', { type: 'NOOP' });
    expect(r4.applied).toBe(true);

    const r5 = sm.apply('c5', { type: 'DEL', key: 'alpha' });
    expect(r5.applied).toBe(true);
    expect(sm.snapshot()).toEqual({});
  });

  it('snapshots and restores cleanly', () => {
    const sm = new KVStateMachine();
    sm.apply('c1', { type: 'SET', key: 'k', value: 'v' });
    const snap = sm.snapshot();
    sm.reset();
    expect(sm.snapshot()).toEqual({});
    sm.restore(snap);
    expect(sm.snapshot()).toEqual({ k: 'v' });
  });

  it('formats commands legibly', () => {
    expect(formatCommand({ type: 'SET', key: 'a', value: 'b' })).toBe('SET a=b');
    expect(formatCommand({ type: 'DEL', key: 'a' })).toBe('DEL a');
    expect(formatCommand({ type: 'CAS', key: 'a', expected: '1', value: '2' })).toBe('CAS a 1→2');
    expect(formatCommand({ type: 'NOOP' })).toBe('NOOP');
  });
});
