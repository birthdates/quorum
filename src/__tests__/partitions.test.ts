import { describe, expect, it } from 'vitest';
import { RaftCluster, getScenarioById } from '../core/index.ts';

describe('Network Partitions, Asymmetric Links & Pre-Vote', () => {
  it('survives split-brain partition and converges cleanly after heal', () => {
    const scenario = getScenarioById('split-brain')!;
    const cluster = new RaftCluster({ scenario });
    const violations = cluster.stepMany(460);
    expect(violations).toEqual([]);
    expect(cluster.allInvariantsOk()).toBe(true);

    const snap = cluster.snapshot();
    for (const id of snap.nodeIds) {
      expect(snap.nodes[id].kvState).toEqual({ v: '2', split: 'survived' });
    }
  });

  it('survives asymmetric link failure scenario', () => {
    const scenario = getScenarioById('asymmetric-drop')!;
    const cluster = new RaftCluster({ scenario });
    const violations = cluster.stepMany(420);
    expect(violations).toEqual([]);
    expect(cluster.allInvariantsOk()).toBe(true);
  });

  it('prevents isolated follower from inflating cluster term when Pre-Vote is enabled', () => {
    const scenario = getScenarioById('prevote-shield')!;
    const cluster = new RaftCluster({ scenario });
    const violations = cluster.stepMany(420);
    expect(violations).toEqual([]);

    const snap = cluster.snapshot();
    const maxTerm = Math.max(...snap.nodeIds.map((id) => snap.nodes[id].persistent.currentTerm));
    // With Pre-Vote enabled, the isolated follower N5 should NOT bump term repeatedly
    expect(maxTerm).toBeLessThanOrEqual(3);
    expect(cluster.allInvariantsOk()).toBe(true);
  });

  it('supports snapshot restore for time-travel scrubbing', () => {
    const cluster = new RaftCluster({ nodeCount: 5, seed: 88 });
    cluster.stepMany(90);
    const earlySnap = cluster.snapshot();
    cluster.submitCommand({ type: 'SET', key: 'later', value: 'yes' });
    cluster.stepMany(40);
    expect(cluster.snapshot().nodes.N1.persistent.log.length).toBeGreaterThanOrEqual(1);

    cluster.restoreSnapshot(earlySnap);
    expect(cluster.getTick()).toBe(earlySnap.tick);
    expect(cluster.snapshot().nodes.N1.persistent.log.length).toBe(0);
  });
});
