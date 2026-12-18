import { InvariantChecker } from './invariants.ts';
import { NetworkSimulator } from './network.ts';
import { SeededRng } from './prng.ts';
import { RaftNode } from './raftNode.ts';
import { formatCommand } from './stateMachine.ts';
import type {
  ClientRequest,
  ClusterController,
  ClusterMetrics,
  ClusterSnapshot,
  CommandOp,
  EventCategory,
  InvariantId,
  InvariantStatus,
  NetworkConfig,
  NodeId,
  RaftConfig,
  ScenarioDefinition,
  SimEvent,
} from './types.ts';

export const DEFAULT_RAFT_CONFIG: RaftConfig = {
  electionTimeoutMin: 28,
  electionTimeoutMax: 52,
  heartbeatInterval: 9,
  preVoteEnabled: false,
};

export const DEFAULT_NETWORK_CONFIG: NetworkConfig = {
  minLatency: 2,
  maxLatency: 5,
  dropRate: 0,
  duplicateRate: 0,
  reorderRate: 0,
};

export interface ClusterOptions {
  nodeCount?: number;
  seed?: number;
  raftConfig?: Partial<RaftConfig>;
  networkConfig?: Partial<NetworkConfig>;
  scenario?: ScenarioDefinition;
  maxEvents?: number;
  maxSnapshots?: number;
  snapshotInterval?: number;
}

export class RaftCluster implements ClusterController {
  private readonly seed: number;
  private readonly nodeIds: NodeId[];
  private readonly rng: SeededRng;
  private readonly nodes: Map<NodeId, RaftNode> = new Map();
  private readonly network: NetworkSimulator;
  private readonly invariants: InvariantChecker;
  private raftConfig: RaftConfig;
  private scenario?: ScenarioDefinition;

  private tickCount = 0;
  private eventId = 0;
  private commandCounter = 0;
  private events: SimEvent[] = [];
  private snapshots: ClusterSnapshot[] = [];
  private clientRequests: ClientRequest[] = [];
  private metrics: ClusterMetrics;
  private readonly maxEvents: number;
  private readonly maxSnapshots: number;
  private readonly snapshotInterval: number;
  private executedActionIndices: Set<number> = new Set();

  constructor(options: ClusterOptions = {}) {
    const scenario = options.scenario;
    this.scenario = scenario;
    const nodeCount = scenario?.nodeCount ?? options.nodeCount ?? 5;
    this.seed = (scenario?.seed ?? options.seed ?? 42069) >>> 0;
    this.maxEvents = options.maxEvents ?? 500;
    this.maxSnapshots = options.maxSnapshots ?? 180;
    this.snapshotInterval = options.snapshotInterval ?? 4;

    this.raftConfig = {
      ...DEFAULT_RAFT_CONFIG,
      ...(scenario?.raftConfig ?? {}),
      ...(options.raftConfig ?? {}),
    };
    if (scenario?.preVoteEnabled !== undefined && options.raftConfig?.preVoteEnabled === undefined) {
      this.raftConfig.preVoteEnabled = scenario.preVoteEnabled;
    }

    const netConfig: NetworkConfig = {
      ...DEFAULT_NETWORK_CONFIG,
      ...(scenario?.networkConfig ?? {}),
      ...(options.networkConfig ?? {}),
    };

    this.rng = new SeededRng(this.seed);
    this.nodeIds = Array.from({ length: nodeCount }, (_, i) => `N${i + 1}`);
    this.network = new NetworkSimulator(netConfig, this.rng);
    this.invariants = new InvariantChecker();

    this.metrics = {
      rpcsSent: 0,
      rpcsDelivered: 0,
      rpcsDropped: 0,
      electionsStarted: 0,
      leadersElected: 0,
      entriesCommitted: 0,
      entriesApplied: 0,
      clientCommandsSubmitted: 0,
      clientCommandsApplied: 0,
      conflictsResolved: 0,
    };

    for (const id of this.nodeIds) {
      const node = new RaftNode(id, this.nodeIds, this.raftConfig, this.rng, {
        send: (from, to, payload) => {
          const msgs = this.network.send(this.tickCount, from, to, payload);
          this.metrics.rpcsSent += msgs.length;
        },
        emit: (category, summary, nodeId, term, detail) => {
          this.emit(category, summary, { nodeId, term, detail });
        },
        onLeaderElected: () => {
          this.metrics.leadersElected += 1;
        },
        onElectionStarted: () => {
          this.metrics.electionsStarted += 1;
        },
        onEntryCommitted: (_nodeId, entry) => {
          this.metrics.entriesCommitted += 1;
          const req = this.clientRequests.find((r) => r.id === entry.commandId);
          if (req && req.status === 'pending') {
            req.status = 'committed';
            req.committedTick = this.tickCount;
          }
        },
        onEntryApplied: (_nodeId, entry, result) => {
          this.metrics.entriesApplied += 1;
          const req = this.clientRequests.find((r) => r.id === entry.commandId);
          if (req && (req.status === 'pending' || req.status === 'committed')) {
            req.status = 'applied';
            req.appliedTick = this.tickCount;
            req.result = result;
            this.metrics.clientCommandsApplied += 1;
          }
        },
        onConflictResolved: (leaderId, followerId) => {
          this.metrics.conflictsResolved += 1;
          this.emit('RPC', `Fast-backup conflict resolved: ${leaderId} → ${followerId}`, {
            from: leaderId,
            to: followerId,
          });
        },
      });
      this.nodes.set(id, node);
    }

    this.emit(
      'ELECTION',
      `Cluster initialized with ${nodeCount} nodes (seed=${this.seed}, preVote=${this.raftConfig.preVoteEnabled})`,
    );
    this.recordSnapshot();
  }

  private emit(
    category: EventCategory,
    summary: string,
    extra?: {
      nodeId?: NodeId;
      from?: NodeId;
      to?: NodeId;
      term?: number;
      detail?: Record<string, unknown>;
    },
  ): void {
    const evt: SimEvent = {
      id: ++this.eventId,
      tick: this.tickCount,
      category,
      summary,
      ...extra,
    };
    this.events.push(evt);
    if (this.events.length > this.maxEvents) {
      this.events.shift();
    }
  }

  getTick(): number {
    return this.tickCount;
  }

  getNodeIds(): NodeId[] {
    return [...this.nodeIds];
  }

  getLeaderId(): NodeId | null {
    // Return the alive leader with the highest term if multiple exist momentarily during a partition
    let best: RaftNode | null = null;
    for (const node of this.nodes.values()) {
      if (node.getStatus() === 'alive' && node.getRole() === 'leader') {
        if (!best || node.getTerm() >= best.getTerm()) {
          best = node;
        }
      }
    }
    return best ? best.id : null;
  }

  /** Advance simulation by 1 tick. Returns any invariant violations detected on this tick. */
  step(): string[] {
    this.tickCount += 1;

    // 1. Run any scheduled scenario actions for this tick
    if (this.scenario) {
      this.scenario.actions.forEach((action, idx) => {
        if (!this.executedActionIndices.has(idx) && action.atTick <= this.tickCount) {
          this.executedActionIndices.add(idx);
          this.emit('FAULT', `Scenario action: ${action.label}`);
          action.apply(this);
        }
      });
    }

    // 2. Deliver due RPC messages
    const { delivered, dropped } = this.network.drainDue(this.tickCount);
    this.metrics.rpcsDropped += dropped.length;
    for (const d of dropped) {
      if (d.payload.kind === 'RequestVote' || d.payload.kind === 'AppendEntries') {
        // Log non-empty AppendEntries or RequestVote drops for observability
        const isHeartbeat = d.payload.kind === 'AppendEntries' && d.payload.entries.length === 0;
        if (!isHeartbeat) {
          this.emit('RPC', `Dropped ${d.payload.kind} ${d.from} → ${d.to} (T${d.payload.term})`, {
            from: d.from,
            to: d.to,
            term: d.payload.term,
          });
        }
      }
    }

    for (const msg of delivered) {
      const target = this.nodes.get(msg.to);
      if (target) {
        this.metrics.rpcsDelivered += 1;
        target.handleRpc(msg.from, msg.payload);
      }
    }

    // 3. Tick all Raft nodes
    for (const node of this.nodes.values()) {
      node.tick();
    }

    // 4. Verify formal Raft safety invariants
    const nodeSnaps = this.nodeIds.map((id) => this.nodes.get(id)!.snapshot());
    const violations = this.invariants.verify(this.tickCount, nodeSnaps);
    for (const v of violations) {
      this.emit('INVARIANT', `VIOLATION: ${v}`);
    }

    // 5. Capture periodic snapshot for time-travel scrubbing
    if (this.tickCount % this.snapshotInterval === 0) {
      this.recordSnapshot();
    }

    return violations;
  }

  /** Advance simulation by N ticks. */
  stepMany(ticks: number): string[] {
    const allViolations: string[] = [];
    for (let i = 0; i < ticks; i++) {
      const v = this.step();
      if (v.length > 0) allViolations.push(...v);
    }
    return allViolations;
  }

  submitCommand(command: CommandOp): ClientRequest {
    const id = `cmd-${++this.commandCounter}`;
    this.metrics.clientCommandsSubmitted += 1;
    const leaderId = this.getLeaderId();

    const req: ClientRequest = {
      id,
      command,
      status: 'pending',
      submittedTick: this.tickCount,
      leaderId: leaderId ?? undefined,
    };

    if (!leaderId) {
      req.status = 'failed';
      req.result = {
        commandId: id,
        applied: false,
        message: 'No leader currently available',
      };
      this.clientRequests.unshift(req);
      this.emit('CLIENT', `Command rejected (no leader): ${formatCommand(command)}`);
      return req;
    }

    const leader = this.nodes.get(leaderId)!;
    this.clientRequests.unshift(req);
    if (this.clientRequests.length > 100) {
      this.clientRequests.pop();
    }
    const entry = leader.appendClientCommand(id, command);
    if (!entry) {
      req.status = 'redirected';
      return req;
    }

    req.logIndex = entry.index;
    req.logTerm = entry.term;
    return req;
  }

  crashNode(nodeId: NodeId): void {
    this.nodes.get(nodeId)?.crash();
  }

  restartNode(nodeId: NodeId): void {
    this.nodes.get(nodeId)?.restart();
  }

  pauseNode(nodeId: NodeId): void {
    this.nodes.get(nodeId)?.pause();
  }

  resumeNode(nodeId: NodeId): void {
    this.nodes.get(nodeId)?.resume();
  }

  setLinkBlocked(from: NodeId, to: NodeId, blocked: boolean, symmetric = false): void {
    this.network.setLinkBlocked(from, to, blocked, symmetric);
    this.emit(
      'FAULT',
      `${blocked ? 'Blocked' : 'Restored'} ${symmetric ? 'bidirectional' : 'directional'} link ${from} ${symmetric ? '↔' : '→'} ${to}`,
      { from, to },
    );
  }

  healAllLinks(): void {
    this.network.healAll();
    this.emit('FAULT', 'Healed all network partitions');
  }

  applyPartition(groups: NodeId[][]): void {
    this.network.applyPartition(this.nodeIds, groups);
    const label = groups.map((g) => `{${g.join(',')}}`).join(' | ');
    this.emit('FAULT', `Applied network partition: ${label}`);
  }

  setNetworkConfig(partial: Partial<NetworkConfig>): void {
    this.network.setConfig(partial);
  }

  setPreVote(enabled: boolean): void {
    this.raftConfig = { ...this.raftConfig, preVoteEnabled: enabled };
    for (const node of this.nodes.values()) {
      node.updateConfig(this.raftConfig);
    }
    this.emit('ELECTION', `Pre-Vote extension ${enabled ? 'ENABLED' : 'DISABLED'}`);
  }

  getEvents(): SimEvent[] {
    return [...this.events];
  }

  getInvariants(): Record<InvariantId, InvariantStatus> {
    return this.invariants.getStatuses();
  }

  allInvariantsOk(): boolean {
    return this.invariants.allOk();
  }

  getSnapshots(): ClusterSnapshot[] {
    return this.snapshots;
  }

  private recordSnapshot(): void {
    this.snapshots.push(this.snapshot());
    if (this.snapshots.length > this.maxSnapshots) {
      this.snapshots.shift();
    }
  }

  snapshot(): ClusterSnapshot {
    const nodes: Record<NodeId, ReturnType<RaftNode['snapshot']>> = {};
    for (const id of this.nodeIds) {
      nodes[id] = this.nodes.get(id)!.snapshot();
    }
    return {
      tick: this.tickCount,
      seed: this.seed,
      nodeIds: [...this.nodeIds],
      nodes,
      inFlight: this.network.getInFlight(),
      blockedLinks: this.network.getBlockedLinks(),
      networkConfig: this.network.getConfig(),
      raftConfig: { ...this.raftConfig },
      clientRequests: this.clientRequests.map((r) => ({ ...r })),
      invariants: this.invariants.getStatuses(),
      metrics: { ...this.metrics },
      lastEventId: this.eventId,
    };
  }

  restoreSnapshot(snap: ClusterSnapshot): void {
    this.tickCount = snap.tick;
    for (const id of this.nodeIds) {
      const nodeSnap = snap.nodes[id];
      if (nodeSnap) {
        this.nodes.get(id)?.restore(nodeSnap);
      }
    }
    this.network.restoreInFlight(snap.inFlight);
    this.network.restoreBlockedLinks(snap.blockedLinks);
    this.network.setConfig(snap.networkConfig);
    this.raftConfig = { ...snap.raftConfig };
    for (const node of this.nodes.values()) {
      node.updateConfig(this.raftConfig);
    }
    this.clientRequests = snap.clientRequests.map((r) => ({ ...r }));
    this.metrics = { ...snap.metrics };
  }

  getScenario(): ScenarioDefinition | undefined {
    return this.scenario;
  }

  exportTrace(): string {
    return JSON.stringify(
      {
        version: 1,
        exportedAt: new Date().toISOString(),
        seed: this.seed,
        scenario: this.scenario?.id ?? null,
        snapshot: this.snapshot(),
        events: this.events,
      },
      null,
      2,
    );
  }
}
