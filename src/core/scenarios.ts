import type { ScenarioDefinition } from './types.ts';

export const SCENARIOS: ScenarioDefinition[] = [
  {
    id: 'healthy-replication',
    name: 'Healthy Cluster',
    subtitle: 'Baseline leader election & log replication',
    description:
      'A clean 5-node cluster elects a leader and commits a sequence of SET and CAS commands with zero packet loss.',
    difficulty: 'Core',
    nodeCount: 5,
    seed: 101,
    actions: [
      {
        atTick: 85,
        label: 'Client SET region=us-east',
        apply: (c) => c.submitCommand({ type: 'SET', key: 'region', value: 'us-east' }),
      },
      {
        atTick: 120,
        label: 'Client SET replicas=3',
        apply: (c) => c.submitCommand({ type: 'SET', key: 'replicas', value: '3' }),
      },
      {
        atTick: 160,
        label: 'Client CAS replicas 3→5',
        apply: (c) => c.submitCommand({ type: 'CAS', key: 'replicas', expected: '3', value: '5' }),
      },
      {
        atTick: 200,
        label: 'Client SET status=ready',
        apply: (c) => c.submitCommand({ type: 'SET', key: 'status', value: 'ready' }),
      },
    ],
  },
  {
    id: 'leader-crash',
    name: 'Leader Crash',
    subtitle: 'Failover & persistent log recovery',
    description:
      'Commits initial entries, crashes the active leader, waits for a new leader to be elected, commits more writes, then restarts the old leader to watch it catch up.',
    difficulty: 'Core',
    nodeCount: 5,
    seed: 202,
    actions: [
      {
        atTick: 80,
        label: 'Client SET epoch=1',
        apply: (c) => c.submitCommand({ type: 'SET', key: 'epoch', value: '1' }),
      },
      {
        atTick: 115,
        label: 'Crash active leader',
        apply: (c) => {
          const leader = c.getLeaderId();
          if (leader) c.crashNode(leader);
        },
      },
      {
        atTick: 210,
        label: 'Client SET epoch=2',
        apply: (c) => c.submitCommand({ type: 'SET', key: 'epoch', value: '2' }),
      },
      {
        atTick: 250,
        label: 'Client SET recovered=true',
        apply: (c) => c.submitCommand({ type: 'SET', key: 'recovered', value: 'true' }),
      },
      {
        atTick: 290,
        label: 'Restart crashed nodes',
        apply: (c) => {
          for (const id of c.getNodeIds()) c.restartNode(id);
        },
      },
    ],
  },
  {
    id: 'split-brain',
    name: 'Split-Brain Partition',
    subtitle: 'Majority vs. minority network split',
    description:
      'Isolates the leader into a 2-node minority partition. The minority cannot commit new writes, while the 3-node majority elects a new leader and commits safely. When healed, the old leader steps down.',
    difficulty: 'Intermediate',
    nodeCount: 5,
    seed: 303,
    actions: [
      {
        atTick: 85,
        label: 'Client SET v=1',
        apply: (c) => c.submitCommand({ type: 'SET', key: 'v', value: '1' }),
      },
      {
        atTick: 120,
        label: 'Partition {N1,N2} | {N3,N4,N5}',
        apply: (c) => {
          const leader = c.getLeaderId() ?? 'N1';
          const others = c.getNodeIds().filter((id) => id !== leader);
          c.applyPartition([[leader, others[0]], others.slice(1)]);
        },
      },
      {
        atTick: 220,
        label: 'Client SET v=2 (majority commits)',
        apply: (c) => c.submitCommand({ type: 'SET', key: 'v', value: '2' }),
      },
      {
        atTick: 270,
        label: 'Client SET split=healed_next',
        apply: (c) => c.submitCommand({ type: 'SET', key: 'split', value: 'survived' }),
      },
      {
        atTick: 330,
        label: 'Heal network partition',
        apply: (c) => c.healAllLinks(),
      },
    ],
  },
  {
    id: 'asymmetric-drop',
    name: 'Asymmetric Failure',
    subtitle: 'One-way packet loss between peers',
    description:
      'Creates a directional link fault where N1 can send to N2/N3, but replies from N2 are severed — a classic production switch misconfiguration.',
    difficulty: 'Intermediate',
    nodeCount: 5,
    seed: 404,
    actions: [
      {
        atTick: 80,
        label: 'Client SET mode=normal',
        apply: (c) => c.submitCommand({ type: 'SET', key: 'mode', value: 'normal' }),
      },
      {
        atTick: 115,
        label: 'Cut directional link N2 → N1',
        apply: (c) => c.setLinkBlocked('N2', 'N1', true, false),
      },
      {
        atTick: 130,
        label: 'Cut directional link N3 → N1',
        apply: (c) => c.setLinkBlocked('N3', 'N1', true, false),
      },
      {
        atTick: 210,
        label: 'Client SET mode=degraded',
        apply: (c) => c.submitCommand({ type: 'SET', key: 'mode', value: 'degraded' }),
      },
      {
        atTick: 300,
        label: 'Heal asymmetric links',
        apply: (c) => c.healAllLinks(),
      },
    ],
  },
  {
    id: 'gc-pause-storm',
    name: 'GC Pause Storm',
    subtitle: 'Stop-the-world leader freeze',
    description:
      'Simulates a long stop-the-world garbage collection pause on the current leader, triggering failover. When the old leader wakes up, it discovers a higher term and steps down cleanly.',
    difficulty: 'Intermediate',
    nodeCount: 5,
    seed: 505,
    actions: [
      {
        atTick: 85,
        label: 'Client SET gc=clean',
        apply: (c) => c.submitCommand({ type: 'SET', key: 'gc', value: 'clean' }),
      },
      {
        atTick: 115,
        label: 'Pause leader (GC freeze)',
        apply: (c) => {
          const leader = c.getLeaderId();
          if (leader) c.pauseNode(leader);
        },
      },
      {
        atTick: 205,
        label: 'Client SET leader=rotated',
        apply: (c) => c.submitCommand({ type: 'SET', key: 'leader', value: 'rotated' }),
      },
      {
        atTick: 245,
        label: 'Resume paused nodes',
        apply: (c) => {
          for (const id of c.getNodeIds()) c.resumeNode(id);
        },
      },
    ],
  },
  {
    id: 'prevote-shield',
    name: 'Pre-Vote Shield',
    subtitle: 'Prevent disruptive term inflation',
    description:
      'Runs with the Pre-Vote extension enabled (Ongaro §9.6). Isolating a follower causes it to probe peers with Pre-Votes instead of inflating the cluster term on rejoin.',
    difficulty: 'Chaos',
    nodeCount: 5,
    seed: 606,
    preVoteEnabled: true,
    actions: [
      {
        atTick: 90,
        label: 'Client SET prevote=on',
        apply: (c) => c.submitCommand({ type: 'SET', key: 'prevote', value: 'on' }),
      },
      {
        atTick: 120,
        label: 'Isolate follower N5',
        apply: (c) => c.applyPartition([['N1', 'N2', 'N3', 'N4'], ['N5']]),
      },
      {
        atTick: 240,
        label: 'Client SET stable=term',
        apply: (c) => c.submitCommand({ type: 'SET', key: 'stable', value: 'term' }),
      },
      {
        atTick: 320,
        label: 'Rejoin N5 (no term bump!)',
        apply: (c) => c.healAllLinks(),
      },
    ],
  },
  {
    id: 'chaos-gauntlet',
    name: 'Chaos Gauntlet',
    subtitle: '15% loss, reordering & duplication',
    description:
      'High-adversity network with 15% random packet drops, 20% message reordering, and 10% duplication. Watch all five Raft safety invariants remain green under fire.',
    difficulty: 'Chaos',
    nodeCount: 5,
    seed: 707,
    networkConfig: {
      minLatency: 2,
      maxLatency: 8,
      dropRate: 0.15,
      reorderRate: 0.2,
      duplicateRate: 0.1,
    },
    actions: [
      {
        atTick: 110,
        label: 'Client SET chaos=alpha',
        apply: (c) => c.submitCommand({ type: 'SET', key: 'chaos', value: 'alpha' }),
      },
      {
        atTick: 180,
        label: 'Client SET chaos=beta',
        apply: (c) => c.submitCommand({ type: 'SET', key: 'chaos', value: 'beta' }),
      },
      {
        atTick: 250,
        label: 'Client SET chaos=gamma',
        apply: (c) => c.submitCommand({ type: 'SET', key: 'chaos', value: 'gamma' }),
      },
      {
        atTick: 330,
        label: 'Client SET verified=true',
        apply: (c) => c.submitCommand({ type: 'SET', key: 'verified', value: 'true' }),
      },
    ],
  },
];

export function getScenarioById(id: string): ScenarioDefinition | undefined {
  return SCENARIOS.find((s) => s.id === id);
}
