import type {
  AppendEntriesArgs,
  AppendEntriesReply,
  CommandOp,
  CommandResult,
  EventCategory,
  LogEntry,
  NodeId,
  NodePersistentState,
  NodeRole,
  NodeSnapshot,
  NodeVolatileState,
  RaftConfig,
  RequestVoteArgs,
  RequestVoteReply,
  RpcPayload,
} from './types.ts';
import type { SeededRng } from './prng.ts';
import { KVStateMachine, formatCommand } from './stateMachine.ts';

export interface NodeCallbacks {
  send: (from: NodeId, to: NodeId, payload: RpcPayload) => void;
  emit: (
    category: EventCategory,
    summary: string,
    nodeId: NodeId,
    term: number,
    detail?: Record<string, unknown>,
  ) => void;
  onLeaderElected: (nodeId: NodeId, term: number) => void;
  onElectionStarted: (nodeId: NodeId, term: number, preVote: boolean) => void;
  onEntryCommitted: (nodeId: NodeId, entry: LogEntry) => void;
  onEntryApplied: (nodeId: NodeId, entry: LogEntry, result: CommandResult) => void;
  onConflictResolved: (leaderId: NodeId, followerId: NodeId) => void;
}

export class RaftNode {
  readonly id: NodeId;
  readonly peers: NodeId[];
  private config: RaftConfig;
  private rng: SeededRng;
  private callbacks: NodeCallbacks;
  private stateMachine: KVStateMachine;

  private persistent: NodePersistentState;
  private volatile: NodeVolatileState;
  private appliedHistory: Array<{ index: number; term: number; commandId: string }> = [];

  constructor(
    id: NodeId,
    allNodeIds: NodeId[],
    config: RaftConfig,
    rng: SeededRng,
    callbacks: NodeCallbacks,
  ) {
    this.id = id;
    this.peers = allNodeIds.filter((p) => p !== id);
    this.config = config;
    this.rng = rng;
    this.callbacks = callbacks;
    this.stateMachine = new KVStateMachine();

    this.persistent = {
      currentTerm: 0,
      votedFor: null,
      log: [],
    };

    this.volatile = {
      commitIndex: 0,
      lastApplied: 0,
      role: 'follower',
      status: 'alive',
      leaderId: null,
      votesReceived: [],
      preVotesReceived: [],
      electionTimer: 0,
      electionTimeout: this.nextElectionTimeout(),
      heartbeatTimer: 0,
      nextIndex: {},
      matchIndex: {},
    };
  }

  private nextElectionTimeout(): number {
    return this.rng.int(this.config.electionTimeoutMin, this.config.electionTimeoutMax);
  }

  private resetElectionTimer(): void {
    this.volatile.electionTimer = 0;
    this.volatile.electionTimeout = this.nextElectionTimeout();
  }

  private majorityCount(): number {
    return Math.floor((this.peers.length + 1) / 2) + 1;
  }

  getLastLogIndex(): number {
    return this.persistent.log.length;
  }

  getLastLogTerm(): number {
    if (this.persistent.log.length === 0) return 0;
    return this.persistent.log[this.persistent.log.length - 1].term;
  }

  private getLogTerm(index: number): number {
    if (index <= 0 || index > this.persistent.log.length) return 0;
    return this.persistent.log[index - 1].term;
  }

  getRole(): NodeRole {
    return this.volatile.role;
  }

  getTerm(): number {
    return this.persistent.currentTerm;
  }

  getLeaderId(): NodeId | null {
    return this.volatile.leaderId;
  }

  getStatus(): NodeVolatileState['status'] {
    return this.volatile.status;
  }

  getCommitIndex(): number {
    return this.volatile.commitIndex;
  }

  updateConfig(config: RaftConfig): void {
    this.config = config;
  }

  crash(): void {
    if (this.volatile.status === 'crashed') return;
    this.volatile.status = 'crashed';
    this.volatile.role = 'follower';
    this.volatile.votesReceived = [];
    this.volatile.preVotesReceived = [];
    this.callbacks.emit('FAULT', `${this.id} crashed (volatile state lost, log preserved)`, this.id, this.persistent.currentTerm);
  }

  restart(): void {
    if (this.volatile.status !== 'crashed') return;
    this.volatile.status = 'alive';
    this.volatile.role = 'follower';
    this.volatile.leaderId = null;
    this.volatile.votesReceived = [];
    this.volatile.preVotesReceived = [];
    // Volatile commitIndex/lastApplied reset on crash recovery; persistent log & term stay intact.
    this.volatile.commitIndex = 0;
    this.volatile.lastApplied = 0;
    this.appliedHistory = [];
    this.stateMachine.reset();
    this.resetElectionTimer();
    this.callbacks.emit(
      'FAULT',
      `${this.id} restarted at term ${this.persistent.currentTerm} (log len=${this.persistent.log.length})`,
      this.id,
      this.persistent.currentTerm,
    );
  }

  pause(): void {
    if (this.volatile.status !== 'alive') return;
    this.volatile.status = 'paused';
    this.callbacks.emit('FAULT', `${this.id} paused (GC stop-the-world)`, this.id, this.persistent.currentTerm);
  }

  resume(): void {
    if (this.volatile.status !== 'paused') return;
    this.volatile.status = 'alive';
    this.callbacks.emit('FAULT', `${this.id} resumed from GC pause`, this.id, this.persistent.currentTerm);
  }

  /** Advance timers by 1 simulation tick. */
  tick(): void {
    if (this.volatile.status !== 'alive') return;

    if (this.volatile.role === 'leader') {
      this.volatile.heartbeatTimer += 1;
      if (this.volatile.heartbeatTimer >= this.config.heartbeatInterval) {
        this.volatile.heartbeatTimer = 0;
        this.broadcastAppendEntries();
      }
    } else {
      this.volatile.electionTimer += 1;
      if (this.volatile.electionTimer >= this.volatile.electionTimeout) {
        if (
          this.config.preVoteEnabled &&
          (this.volatile.role === 'follower' || this.volatile.role === 'pre-candidate')
        ) {
          this.startPreVote();
        } else {
          this.startElection();
        }
      }
    }

    this.applyCommittedEntries();
  }

  /** Submit a client command to this node. Returns the created LogEntry if leader, else null. */
  appendClientCommand(commandId: string, command: CommandOp): LogEntry | null {
    if (this.volatile.status !== 'alive' || this.volatile.role !== 'leader') {
      return null;
    }
    const entry: LogEntry = {
      index: this.persistent.log.length + 1,
      term: this.persistent.currentTerm,
      command,
      commandId,
    };
    this.persistent.log.push(entry);
    this.callbacks.emit(
      'CLIENT',
      `Leader ${this.id} appended #${entry.index} (T${entry.term}) ${formatCommand(command)}`,
      this.id,
      this.persistent.currentTerm,
      { index: entry.index, commandId },
    );

    // Handle single-node cluster edge case
    if (this.peers.length === 0) {
      this.volatile.commitIndex = entry.index;
      this.callbacks.onEntryCommitted(this.id, entry);
      this.applyCommittedEntries();
      return entry;
    }

    this.broadcastAppendEntries();
    return entry;
  }

  private stepDown(newTerm: number, reason: string): void {
    const wasLeader = this.volatile.role === 'leader';
    this.persistent.currentTerm = newTerm;
    this.persistent.votedFor = null;
    this.volatile.role = 'follower';
    this.volatile.leaderId = null;
    this.volatile.votesReceived = [];
    this.volatile.preVotesReceived = [];
    this.resetElectionTimer();
    if (wasLeader) {
      this.callbacks.emit('ELECTION', `Leader ${this.id} stepped down to follower (T${newTerm}): ${reason}`, this.id, newTerm);
    }
  }

  private startPreVote(): void {
    this.volatile.role = 'pre-candidate';
    this.volatile.preVotesReceived = [this.id];
    this.resetElectionTimer();
    const nextTerm = this.persistent.currentTerm + 1;
    this.callbacks.onElectionStarted(this.id, nextTerm, true);
    this.callbacks.emit(
      'ELECTION',
      `${this.id} started Pre-Vote for term ${nextTerm}`,
      this.id,
      this.persistent.currentTerm,
    );

    const args: RequestVoteArgs = {
      kind: 'RequestVote',
      term: nextTerm,
      candidateId: this.id,
      lastLogIndex: this.getLastLogIndex(),
      lastLogTerm: this.getLastLogTerm(),
      preVote: true,
    };

    for (const peer of this.peers) {
      this.callbacks.send(this.id, peer, args);
    }

    if (this.volatile.preVotesReceived.length >= this.majorityCount()) {
      this.startElection();
    }
  }

  private startElection(): void {
    this.persistent.currentTerm += 1;
    this.volatile.role = 'candidate';
    this.volatile.leaderId = null;
    this.persistent.votedFor = this.id;
    this.volatile.votesReceived = [this.id];
    this.volatile.preVotesReceived = [];
    this.resetElectionTimer();

    this.callbacks.onElectionStarted(this.id, this.persistent.currentTerm, false);
    this.callbacks.emit(
      'ELECTION',
      `${this.id} started election for term ${this.persistent.currentTerm}`,
      this.id,
      this.persistent.currentTerm,
    );

    if (this.volatile.votesReceived.length >= this.majorityCount()) {
      this.becomeLeader();
      return;
    }

    const args: RequestVoteArgs = {
      kind: 'RequestVote',
      term: this.persistent.currentTerm,
      candidateId: this.id,
      lastLogIndex: this.getLastLogIndex(),
      lastLogTerm: this.getLastLogTerm(),
    };

    for (const peer of this.peers) {
      this.callbacks.send(this.id, peer, args);
    }
  }

  private becomeLeader(): void {
    this.volatile.role = 'leader';
    this.volatile.leaderId = this.id;
    this.volatile.heartbeatTimer = 0;
    const lastIdx = this.getLastLogIndex();
    this.volatile.nextIndex = {};
    this.volatile.matchIndex = {};
    for (const peer of this.peers) {
      this.volatile.nextIndex[peer] = lastIdx + 1;
      this.volatile.matchIndex[peer] = 0;
    }
    this.callbacks.onLeaderElected(this.id, this.persistent.currentTerm);
    this.callbacks.emit(
      'ELECTION',
      `${this.id} elected LEADER for term ${this.persistent.currentTerm}`,
      this.id,
      this.persistent.currentTerm,
    );
    this.broadcastAppendEntries();
  }

  private broadcastAppendEntries(): void {
    for (const peer of this.peers) {
      this.sendAppendEntriesTo(peer);
    }
  }

  private sendAppendEntriesTo(peer: NodeId): void {
    const nextIdx = this.volatile.nextIndex[peer] ?? this.getLastLogIndex() + 1;
    const prevLogIndex = Math.max(0, nextIdx - 1);
    const prevLogTerm = this.getLogTerm(prevLogIndex);
    const entries = this.persistent.log.slice(prevLogIndex).map((e) => ({ ...e }));

    const args: AppendEntriesArgs = {
      kind: 'AppendEntries',
      term: this.persistent.currentTerm,
      leaderId: this.id,
      prevLogIndex,
      prevLogTerm,
      entries,
      leaderCommit: this.volatile.commitIndex,
    };

    this.callbacks.send(this.id, peer, args);
  }

  handleRpc(from: NodeId, payload: RpcPayload): void {
    if (this.volatile.status !== 'alive') return;

    switch (payload.kind) {
      case 'RequestVote':
        this.handleRequestVote(from, payload);
        break;
      case 'RequestVoteReply':
        this.handleRequestVoteReply(from, payload);
        break;
      case 'AppendEntries':
        this.handleAppendEntries(from, payload);
        break;
      case 'AppendEntriesReply':
        this.handleAppendEntriesReply(from, payload);
        break;
    }
  }

  private isLogUpToDate(candidateLastTerm: number, candidateLastIndex: number): boolean {
    const myLastTerm = this.getLastLogTerm();
    const myLastIndex = this.getLastLogIndex();
    if (candidateLastTerm !== myLastTerm) {
      return candidateLastTerm > myLastTerm;
    }
    return candidateLastIndex >= myLastIndex;
  }

  private handleRequestVote(from: NodeId, args: RequestVoteArgs): void {
    // Handle Pre-Vote request without mutating term or votedFor
    if (args.preVote) {
      const hasRecentLeader =
        this.volatile.role === 'leader' ||
        (this.volatile.leaderId !== null && this.volatile.electionTimer < this.config.electionTimeoutMin);
      const logOk = this.isLogUpToDate(args.lastLogTerm, args.lastLogIndex);
      const termOk = args.term >= this.persistent.currentTerm;
      const grant = !hasRecentLeader && termOk && logOk;
      const reply: RequestVoteReply = {
        kind: 'RequestVoteReply',
        term: this.persistent.currentTerm,
        voteGranted: grant,
        preVote: true,
      };
      this.callbacks.send(this.id, from, reply);
      return;
    }

    if (args.term < this.persistent.currentTerm) {
      this.callbacks.send(this.id, from, {
        kind: 'RequestVoteReply',
        term: this.persistent.currentTerm,
        voteGranted: false,
      });
      return;
    }

    if (args.term > this.persistent.currentTerm) {
      this.stepDown(args.term, `received RequestVote from ${from}`);
    }

    const canVote =
      this.persistent.votedFor === null || this.persistent.votedFor === args.candidateId;
    const logOk = this.isLogUpToDate(args.lastLogTerm, args.lastLogIndex);

    if (canVote && logOk) {
      this.persistent.votedFor = args.candidateId;
      this.resetElectionTimer();
      this.callbacks.emit(
        'ELECTION',
        `${this.id} granted vote to ${args.candidateId} (T${args.term})`,
        this.id,
        this.persistent.currentTerm,
      );
      this.callbacks.send(this.id, from, {
        kind: 'RequestVoteReply',
        term: this.persistent.currentTerm,
        voteGranted: true,
      });
    } else {
      this.callbacks.send(this.id, from, {
        kind: 'RequestVoteReply',
        term: this.persistent.currentTerm,
        voteGranted: false,
      });
    }
  }

  private handleRequestVoteReply(from: NodeId, reply: RequestVoteReply): void {
    if (reply.preVote) {
      if (this.volatile.role !== 'pre-candidate') return;
      if (reply.term > this.persistent.currentTerm) {
        this.stepDown(reply.term, `higher term from ${from} during Pre-Vote`);
        return;
      }
      if (reply.voteGranted && !this.volatile.preVotesReceived.includes(from)) {
        this.volatile.preVotesReceived.push(from);
        if (this.volatile.preVotesReceived.length >= this.majorityCount()) {
          this.startElection();
        }
      }
      return;
    }

    if (reply.term > this.persistent.currentTerm) {
      this.stepDown(reply.term, `higher term from ${from}`);
      return;
    }

    if (this.volatile.role !== 'candidate' || reply.term !== this.persistent.currentTerm) {
      return;
    }

    if (reply.voteGranted && !this.volatile.votesReceived.includes(from)) {
      this.volatile.votesReceived.push(from);
      if (this.volatile.votesReceived.length >= this.majorityCount()) {
        this.becomeLeader();
      }
    }
  }

  private handleAppendEntries(from: NodeId, args: AppendEntriesArgs): void {
    if (args.term < this.persistent.currentTerm) {
      this.callbacks.send(this.id, from, {
        kind: 'AppendEntriesReply',
        term: this.persistent.currentTerm,
        success: false,
        matchIndex: 0,
      });
      return;
    }

    if (args.term > this.persistent.currentTerm || this.volatile.role !== 'follower') {
      this.stepDown(args.term, `received AppendEntries from leader ${args.leaderId}`);
    }

    this.volatile.leaderId = args.leaderId;
    this.resetElectionTimer();

    // Consistency check on prevLogIndex / prevLogTerm
    if (args.prevLogIndex > this.persistent.log.length) {
      this.callbacks.send(this.id, from, {
        kind: 'AppendEntriesReply',
        term: this.persistent.currentTerm,
        success: false,
        matchIndex: 0,
        conflictIndex: this.persistent.log.length + 1,
      });
      return;
    }

    if (args.prevLogIndex > 0) {
      const localTerm = this.getLogTerm(args.prevLogIndex);
      if (localTerm !== args.prevLogTerm) {
        // Fast backup: find first index with conflictTerm
        let conflictIndex = args.prevLogIndex;
        while (conflictIndex > 1 && this.getLogTerm(conflictIndex - 1) === localTerm) {
          conflictIndex -= 1;
        }
        this.callbacks.send(this.id, from, {
          kind: 'AppendEntriesReply',
          term: this.persistent.currentTerm,
          success: false,
          matchIndex: 0,
          conflictTerm: localTerm,
          conflictIndex,
        });
        return;
      }
    }

    // Append/reconcile new entries
    for (const entry of args.entries) {
      const existing = this.persistent.log[entry.index - 1];
      if (existing) {
        if (existing.term !== entry.term) {
          // Conflict: delete existing entry and everything after it
          this.persistent.log.splice(entry.index - 1);
          this.persistent.log.push({ ...entry });
        }
      } else {
        this.persistent.log.push({ ...entry });
      }
    }

    const matchIndex = args.prevLogIndex + args.entries.length;

    // Advance commitIndex per §5.3 rule 5
    if (args.leaderCommit > this.volatile.commitIndex) {
      const newCommit = Math.min(args.leaderCommit, this.persistent.log.length);
      if (newCommit > this.volatile.commitIndex) {
        for (let idx = this.volatile.commitIndex + 1; idx <= newCommit; idx++) {
          const entry = this.persistent.log[idx - 1];
          if (entry) this.callbacks.onEntryCommitted(this.id, entry);
        }
        this.volatile.commitIndex = newCommit;
        this.applyCommittedEntries();
      }
    }

    this.callbacks.send(this.id, from, {
      kind: 'AppendEntriesReply',
      term: this.persistent.currentTerm,
      success: true,
      matchIndex,
    });
  }

  private handleAppendEntriesReply(from: NodeId, reply: AppendEntriesReply): void {
    if (reply.term > this.persistent.currentTerm) {
      this.stepDown(reply.term, `higher term from ${from}`);
      return;
    }

    if (this.volatile.role !== 'leader' || reply.term !== this.persistent.currentTerm) {
      return;
    }

    if (!reply.success) {
      this.callbacks.onConflictResolved(this.id, from);
      const curNext = this.volatile.nextIndex[from] ?? this.getLastLogIndex() + 1;
      if (reply.conflictIndex !== undefined) {
        if (reply.conflictTerm !== undefined) {
          // Search leader's log for conflictTerm
          let lastWithTerm = -1;
          for (let i = this.persistent.log.length - 1; i >= 0; i--) {
            if (this.persistent.log[i].term === reply.conflictTerm) {
              lastWithTerm = this.persistent.log[i].index;
              break;
            }
          }
          this.volatile.nextIndex[from] =
            lastWithTerm > 0 ? Math.min(curNext, lastWithTerm + 1) : reply.conflictIndex;
        } else {
          this.volatile.nextIndex[from] = Math.max(1, reply.conflictIndex);
        }
      } else {
        this.volatile.nextIndex[from] = Math.max(1, curNext - 1);
      }
      this.sendAppendEntriesTo(from);
      return;
    }

    // Update matchIndex & nextIndex monotonically
    const prevMatch = this.volatile.matchIndex[from] ?? 0;
    if (reply.matchIndex > prevMatch) {
      this.volatile.matchIndex[from] = reply.matchIndex;
    }
    this.volatile.nextIndex[from] = Math.max(
      this.volatile.nextIndex[from] ?? 1,
      (this.volatile.matchIndex[from] ?? 0) + 1,
    );

    this.advanceLeaderCommitIndex();
  }

  /** §5.4.2: Leader only commits entries from its CURRENT term by counting replicas. */
  private advanceLeaderCommitIndex(): void {
    const lastIdx = this.getLastLogIndex();
    for (let n = lastIdx; n > this.volatile.commitIndex; n--) {
      if (this.getLogTerm(n) !== this.persistent.currentTerm) {
        continue;
      }
      let replicatedCount = 1; // self
      for (const peer of this.peers) {
        if ((this.volatile.matchIndex[peer] ?? 0) >= n) {
          replicatedCount += 1;
        }
      }
      if (replicatedCount >= this.majorityCount()) {
        for (let idx = this.volatile.commitIndex + 1; idx <= n; idx++) {
          const entry = this.persistent.log[idx - 1];
          if (entry) this.callbacks.onEntryCommitted(this.id, entry);
        }
        this.volatile.commitIndex = n;
        this.callbacks.emit(
          'COMMIT',
          `Leader ${this.id} committed up to #${n} (T${this.persistent.currentTerm})`,
          this.id,
          this.persistent.currentTerm,
          { commitIndex: n },
        );
        this.applyCommittedEntries();
        break;
      }
    }
  }

  private applyCommittedEntries(): void {
    while (this.volatile.lastApplied < this.volatile.commitIndex) {
      const nextIdx = this.volatile.lastApplied + 1;
      const entry = this.persistent.log[nextIdx - 1];
      if (!entry) break;
      const result = this.stateMachine.apply(entry.commandId, entry.command);
      this.volatile.lastApplied = nextIdx;
      this.appliedHistory.push({
        index: entry.index,
        term: entry.term,
        commandId: entry.commandId,
      });
      this.callbacks.onEntryApplied(this.id, entry, result);
    }
  }

  snapshot(): NodeSnapshot {
    return {
      id: this.id,
      persistent: {
        currentTerm: this.persistent.currentTerm,
        votedFor: this.persistent.votedFor,
        log: this.persistent.log.map((e) => ({ ...e })),
      },
      volatile: {
        ...this.volatile,
        votesReceived: [...this.volatile.votesReceived],
        preVotesReceived: [...this.volatile.preVotesReceived],
        nextIndex: { ...this.volatile.nextIndex },
        matchIndex: { ...this.volatile.matchIndex },
      },
      kvState: this.stateMachine.snapshot(),
      appliedHistory: this.appliedHistory.map((h) => ({ ...h })),
    };
  }

  restore(snap: NodeSnapshot): void {
    this.persistent = {
      currentTerm: snap.persistent.currentTerm,
      votedFor: snap.persistent.votedFor,
      log: snap.persistent.log.map((e) => ({ ...e })),
    };
    this.volatile = {
      ...snap.volatile,
      votesReceived: [...snap.volatile.votesReceived],
      preVotesReceived: [...snap.volatile.preVotesReceived],
      nextIndex: { ...snap.volatile.nextIndex },
      matchIndex: { ...snap.volatile.matchIndex },
    };
    this.stateMachine.restore(snap.kvState);
    this.appliedHistory = snap.appliedHistory.map((h) => ({ ...h }));
  }
}
