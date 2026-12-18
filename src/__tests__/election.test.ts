import { describe, expect, it } from 'vitest';
import { RaftCluster } from '../core/index.ts';

describe('Leader Election & Failover', () => {
  it('elects exactly one leader in a healthy 5-node cluster', () => {
    const cluster = new RaftCluster({ nodeCount: 5, seed: 42 });
    const violations = cluster.stepMany(120);
    expect(violations).toEqual([]);

    const snap = cluster.snapshot();
    const leaders = snap.nodeIds.filter((id) => snap.nodes[id].volatile.role === 'leader');
    expect(leaders.length).toBe(1);
    expect(snap.metrics.leadersElected).toBeGreaterThanOrEqual(1);
    expect(cluster.allInvariantsOk()).toBe(true);
  });

  it('handles leader crash and elects a new leader in a higher term', () => {
    const cluster = new RaftCluster({ nodeCount: 5, seed: 777 });
    cluster.stepMany(100);
    const firstLeader = cluster.getLeaderId();
    expect(firstLeader).not.toBeNull();
    const firstTerm = cluster.snapshot().nodes[firstLeader!].persistent.currentTerm;

    cluster.crashNode(firstLeader!);
    const violations = cluster.stepMany(140);
    expect(violations).toEqual([]);

    const secondLeader = cluster.getLeaderId();
    expect(secondLeader).not.toBeNull();
    expect(secondLeader).not.toBe(firstLeader);
    const secondTerm = cluster.snapshot().nodes[secondLeader!].persistent.currentTerm;
    expect(secondTerm).toBeGreaterThan(firstTerm);
    expect(cluster.allInvariantsOk()).toBe(true);
  });

  it('supports single-node cluster immediate commit', () => {
    const cluster = new RaftCluster({ nodeCount: 1, seed: 7 });
    cluster.stepMany(60);
    expect(cluster.getLeaderId()).toBe('N1');
    const req = cluster.submitCommand({ type: 'SET', key: 'solo', value: 'yes' });
    cluster.stepMany(5);
    expect(req.status).toBe('applied');
    expect(cluster.snapshot().nodes.N1.kvState).toEqual({ solo: 'yes' });
  });

  it('is strictly deterministic for identical seeds', () => {
    const a = new RaftCluster({ nodeCount: 5, seed: 2026 });
    const b = new RaftCluster({ nodeCount: 5, seed: 2026 });
    a.stepMany(150);
    b.stepMany(150);
    a.submitCommand({ type: 'SET', key: 'det', value: '42' });
    b.submitCommand({ type: 'SET', key: 'det', value: '42' });
    a.stepMany(100);
    b.stepMany(100);
    expect(a.snapshot().metrics).toEqual(b.snapshot().metrics);
    expect(a.snapshot().nodes.N1.kvState).toEqual(b.snapshot().nodes.N1.kvState);
    expect(a.getLeaderId()).toEqual(b.getLeaderId());
  });
});
