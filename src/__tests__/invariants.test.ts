import { describe, expect, it } from 'vitest';
import { InvariantChecker, RaftCluster, SeededRng, type NodeSnapshot } from '../core/index.ts';

function makeNode(overrides: Partial<NodeSnapshot> & { id: string }): NodeSnapshot {
  return {
    id: overrides.id,
    persistent: overrides.persistent ?? { currentTerm: 1, votedFor: null, log: [] },
    volatile: overrides.volatile ?? {
      commitIndex: 0,
      lastApplied: 0,
      role: 'follower',
      status: 'alive',
      leaderId: null,
      votesReceived: [],
      preVotesReceived: [],
      electionTimer: 0,
      electionTimeout: 30,
      heartbeatTimer: 0,
      nextIndex: {},
      matchIndex: {},
    },
    kvState: overrides.kvState ?? {},
    appliedHistory: overrides.appliedHistory ?? [],
  };
}

describe('InvariantChecker', () => {
  it('detects Election Safety violation when two leaders exist in the same term', () => {
    const checker = new InvariantChecker();
    const n1 = makeNode({ id: 'N1' });
    const n2 = makeNode({ id: 'N2' });
    n1.volatile.role = 'leader';
    n2.volatile.role = 'leader';
    const violations = checker.verify(10, [n1, n2]);
    expect(violations.some((v) => v.startsWith('ELECTION_SAFETY'))).toBe(true);
    expect(checker.getStatuses().ELECTION_SAFETY.ok).toBe(false);
  });

  it('detects Log Matching violation', () => {
    const checker = new InvariantChecker();
    const n1 = makeNode({
      id: 'N1',
      persistent: {
        currentTerm: 2,
        votedFor: null,
        log: [
          { index: 1, term: 1, commandId: 'a', command: { type: 'SET', key: 'k', value: '1' } },
          { index: 2, term: 2, commandId: 'b', command: { type: 'SET', key: 'k', value: '2' } },
        ],
      },
    });
    const n2 = makeNode({
      id: 'N2',
      persistent: {
        currentTerm: 2,
        votedFor: null,
        log: [
          { index: 1, term: 1, commandId: 'DIFFERENT', command: { type: 'SET', key: 'k', value: 'X' } },
          { index: 2, term: 2, commandId: 'b', command: { type: 'SET', key: 'k', value: '2' } },
        ],
      },
    });
    const violations = checker.verify(15, [n1, n2]);
    expect(violations.some((v) => v.startsWith('LOG_MATCHING'))).toBe(true);
  });

  it('detects State Machine Safety violation', () => {
    const checker = new InvariantChecker();
    const n1 = makeNode({
      id: 'N1',
      appliedHistory: [{ index: 1, term: 1, commandId: 'cmd-1' }],
    });
    const n2 = makeNode({
      id: 'N2',
      appliedHistory: [{ index: 1, term: 1, commandId: 'cmd-99' }],
    });
    const violations = checker.verify(20, [n1, n2]);
    expect(violations.some((v) => v.startsWith('STATE_MACHINE_SAFETY'))).toBe(true);
  });
});

describe('Chaos Fuzzing (All 5 Safety Invariants)', () => {
  it('holds all invariants across multiple randomized seeds with faults', () => {
    const seeds = [1001, 2002, 3003, 4004, 5005];
    for (const seed of seeds) {
      const rng = new SeededRng(seed);
      const cluster = new RaftCluster({
        nodeCount: 5,
        seed,
        networkConfig: {
          minLatency: 1,
          maxLatency: 6,
          dropRate: 0.1,
          duplicateRate: 0.05,
          reorderRate: 0.15,
        },
        maxEvents: 40,
        maxSnapshots: 2,
        snapshotInterval: 99999,
      });

      for (let t = 1; t <= 1200; t++) {
        if (t % 90 === 0) {
          cluster.submitCommand({ type: 'SET', key: `k${rng.int(1, 4)}`, value: `v${rng.int(1, 99)}` });
        }
        if (t % 240 === 0) {
          const all = cluster.getNodeIds();
          const cut = rng.int(1, all.length - 1);
          cluster.applyPartition([all.slice(0, cut), all.slice(cut)]);
        }
        if (t % 240 === 120) {
          cluster.healAllLinks();
          for (const id of cluster.getNodeIds()) {
            cluster.restartNode(id);
            cluster.resumeNode(id);
          }
        }
        const violations = cluster.step();
        expect(violations).toEqual([]);
      }
      expect(cluster.allInvariantsOk()).toBe(true);
    }
  });
});
