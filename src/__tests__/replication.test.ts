import { describe, expect, it } from 'vitest';
import { RaftCluster } from '../core/index.ts';

describe('Log Replication & Convergence', () => {
  it('replicates SET, CAS, and DEL across all 5 nodes', () => {
    const cluster = new RaftCluster({ nodeCount: 5, seed: 101 });
    cluster.stepMany(90);

    const r1 = cluster.submitCommand({ type: 'SET', key: 'x', value: '10' });
    cluster.stepMany(30);
    const r2 = cluster.submitCommand({ type: 'CAS', key: 'x', expected: '10', value: '20' });
    cluster.stepMany(30);
    const r3 = cluster.submitCommand({ type: 'SET', key: 'y', value: 'keep' });
    cluster.stepMany(30);
    const r4 = cluster.submitCommand({ type: 'DEL', key: 'x' });
    cluster.stepMany(45);

    expect(r1.status).toBe('applied');
    expect(r2.status).toBe('applied');
    expect(r3.status).toBe('applied');
    expect(r4.status).toBe('applied');

    const snap = cluster.snapshot();
    for (const id of snap.nodeIds) {
      expect(snap.nodes[id].kvState).toEqual({ y: 'keep' });
      expect(snap.nodes[id].persistent.log.length).toBe(4);
      expect(snap.nodes[id].volatile.commitIndex).toBe(4);
    }
    expect(cluster.allInvariantsOk()).toBe(true);
  });

  it('catches up a crashed follower after restart', () => {
    const cluster = new RaftCluster({ nodeCount: 5, seed: 314 });
    cluster.stepMany(90);
    const leader = cluster.getLeaderId()!;
    const victim = cluster.getNodeIds().find((id) => id !== leader)!;

    cluster.crashNode(victim);
    cluster.submitCommand({ type: 'SET', key: 'a', value: '1' });
    cluster.stepMany(30);
    cluster.submitCommand({ type: 'SET', key: 'b', value: '2' });
    cluster.stepMany(30);

    expect(cluster.snapshot().nodes[victim].persistent.log.length).toBe(0);

    cluster.restartNode(victim);
    cluster.stepMany(60);

    expect(cluster.snapshot().nodes[victim].kvState).toEqual({ a: '1', b: '2' });
    expect(cluster.snapshot().nodes[victim].volatile.commitIndex).toBe(2);
    expect(cluster.allInvariantsOk()).toBe(true);
  });

  it('rejects client commands gracefully when no leader exists', () => {
    const cluster = new RaftCluster({ nodeCount: 3, seed: 12 });
    const req = cluster.submitCommand({ type: 'SET', key: 'k', value: 'v' });
    expect(req.status).toBe('failed');
    expect(req.result?.applied).toBe(false);
  });
});
