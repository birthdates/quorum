import type {
  InvariantId,
  InvariantStatus,
  LogEntry,
  NodeId,
  NodeSnapshot,
} from './types.ts';

/**
 * Tracks and continuously verifies the five canonical Raft safety invariants
 * (Ongaro & Ousterhout, Figure 3).
 */
export class InvariantChecker {
  private statuses: Record<InvariantId, InvariantStatus>;
  /** term -> leaderId elected in that term */
  private leadersByTerm: Map<number, NodeId> = new Map();
  /** Previous leader logs keyed by `${nodeId}:${term}` to verify Leader Append-Only */
  private leaderLogHistory: Map<string, LogEntry[]> = new Map();
  /** Committed entries seen across the cluster: index -> { term, commandId } */
  private committedEntries: Map<number, { term: number; commandId: string }> = new Map();
  /** Applied entries seen across all nodes: index -> { term, commandId, nodeId } */
  private appliedEntries: Map<number, { term: number; commandId: string; nodeId: NodeId }> =
    new Map();

  constructor() {
    this.statuses = {
      ELECTION_SAFETY: {
        id: 'ELECTION_SAFETY',
        name: 'Election Safety',
        description: 'At most one leader can be elected in a given term.',
        ok: true,
        checksPassed: 0,
        violations: 0,
      },
      LEADER_APPEND_ONLY: {
        id: 'LEADER_APPEND_ONLY',
        name: 'Leader Append-Only',
        description: 'A leader never overwrites or deletes entries in its log.',
        ok: true,
        checksPassed: 0,
        violations: 0,
      },
      LOG_MATCHING: {
        id: 'LOG_MATCHING',
        name: 'Log Matching',
        description: 'If two logs share an entry with the same index and term, all prior entries match.',
        ok: true,
        checksPassed: 0,
        violations: 0,
      },
      LEADER_COMPLETENESS: {
        id: 'LEADER_COMPLETENESS',
        name: 'Leader Completeness',
        description: 'If an entry is committed in a term, it is present in the logs of all leaders for higher terms.',
        ok: true,
        checksPassed: 0,
        violations: 0,
      },
      STATE_MACHINE_SAFETY: {
        id: 'STATE_MACHINE_SAFETY',
        name: 'State Machine Safety',
        description: 'No two servers ever apply different log entries at the same index.',
        ok: true,
        checksPassed: 0,
        violations: 0,
      },
    };
  }

  private pass(id: InvariantId): void {
    this.statuses[id].checksPassed += 1;
  }

  private fail(id: InvariantId, message: string): void {
    const s = this.statuses[id];
    s.ok = false;
    s.violations += 1;
    s.lastViolation = message;
  }

  verify(tick: number, nodes: NodeSnapshot[]): string[] {
    const newViolations: string[] = [];

    // 1. Election Safety & 2. Leader Append-Only
    for (const node of nodes) {
      if (node.volatile.role !== 'leader') continue;
      const term = node.persistent.currentTerm;

      const existingLeader = this.leadersByTerm.get(term);
      if (existingLeader && existingLeader !== node.id) {
        const msg = `[t=${tick}] Term ${term}: two leaders (${existingLeader} and ${node.id})`;
        this.fail('ELECTION_SAFETY', msg);
        newViolations.push(`ELECTION_SAFETY: ${msg}`);
      } else {
        this.leadersByTerm.set(term, node.id);
        this.pass('ELECTION_SAFETY');
      }

      const key = `${node.id}:${term}`;
      const prevLog = this.leaderLogHistory.get(key);
      if (prevLog) {
        if (node.persistent.log.length < prevLog.length) {
          const msg = `[t=${tick}] Leader ${node.id} (term ${term}) truncated its log from ${prevLog.length} to ${node.persistent.log.length}`;
          this.fail('LEADER_APPEND_ONLY', msg);
          newViolations.push(`LEADER_APPEND_ONLY: ${msg}`);
        } else {
          let intact = true;
          for (let i = 0; i < prevLog.length; i++) {
            const cur = node.persistent.log[i];
            if (
              cur.index !== prevLog[i].index ||
              cur.term !== prevLog[i].term ||
              cur.commandId !== prevLog[i].commandId
            ) {
              const msg = `[t=${tick}] Leader ${node.id} (term ${term}) mutated entry at index ${prevLog[i].index}`;
              this.fail('LEADER_APPEND_ONLY', msg);
              newViolations.push(`LEADER_APPEND_ONLY: ${msg}`);
              intact = false;
              break;
            }
          }
          if (intact) this.pass('LEADER_APPEND_ONLY');
        }
      } else {
        this.pass('LEADER_APPEND_ONLY');
      }
      this.leaderLogHistory.set(key, node.persistent.log.map((e) => ({ ...e })));
    }

    // 3. Log Matching
    let logMatchingOk = true;
    for (let a = 0; a < nodes.length; a++) {
      for (let b = a + 1; b < nodes.length; b++) {
        const logA = nodes[a].persistent.log;
        const logB = nodes[b].persistent.log;
        const minLen = Math.min(logA.length, logB.length);
        let matchedUpTo = -1;
        for (let i = minLen - 1; i >= 0; i--) {
          if (logA[i].index === logB[i].index && logA[i].term === logB[i].term) {
            matchedUpTo = i;
            break;
          }
        }
        if (matchedUpTo >= 0) {
          for (let k = 0; k <= matchedUpTo; k++) {
            if (
              logA[k].index !== logB[k].index ||
              logA[k].term !== logB[k].term ||
              logA[k].commandId !== logB[k].commandId
            ) {
              const msg = `[t=${tick}] Log mismatch between ${nodes[a].id} and ${nodes[b].id} at index ${k + 1} (matching at ${matchedUpTo + 1})`;
              this.fail('LOG_MATCHING', msg);
              newViolations.push(`LOG_MATCHING: ${msg}`);
              logMatchingOk = false;
              break;
            }
          }
        }
      }
    }
    if (logMatchingOk) this.pass('LOG_MATCHING');

    // Track committed entries from all nodes
    for (const node of nodes) {
      const ci = node.volatile.commitIndex;
      for (let i = 0; i < Math.min(ci, node.persistent.log.length); i++) {
        const entry = node.persistent.log[i];
        if (!this.committedEntries.has(entry.index)) {
          this.committedEntries.set(entry.index, {
            term: entry.term,
            commandId: entry.commandId,
          });
        }
      }
    }

    // 4. Leader Completeness
    let completenessOk = true;
    for (const node of nodes) {
      if (node.volatile.role !== 'leader') continue;
      for (const [idx, committed] of this.committedEntries.entries()) {
        if (committed.term < node.persistent.currentTerm) {
          const entry = node.persistent.log[idx - 1];
          if (!entry || entry.term !== committed.term || entry.commandId !== committed.commandId) {
            const msg = `[t=${tick}] Leader ${node.id} (term ${node.persistent.currentTerm}) missing committed entry index=${idx} term=${committed.term}`;
            this.fail('LEADER_COMPLETENESS', msg);
            newViolations.push(`LEADER_COMPLETENESS: ${msg}`);
            completenessOk = false;
            break;
          }
        }
      }
    }
    if (completenessOk) this.pass('LEADER_COMPLETENESS');

    // 5. State Machine Safety
    let smOk = true;
    for (const node of nodes) {
      for (const item of node.appliedHistory) {
        const prev = this.appliedEntries.get(item.index);
        if (prev) {
          if (prev.term !== item.term || prev.commandId !== item.commandId) {
            const msg = `[t=${tick}] Divergent apply at index ${item.index}: ${prev.nodeId}(${prev.commandId}) vs ${node.id}(${item.commandId})`;
            this.fail('STATE_MACHINE_SAFETY', msg);
            newViolations.push(`STATE_MACHINE_SAFETY: ${msg}`);
            smOk = false;
          }
        } else {
          this.appliedEntries.set(item.index, {
            term: item.term,
            commandId: item.commandId,
            nodeId: node.id,
          });
        }
      }
    }
    if (smOk) this.pass('STATE_MACHINE_SAFETY');

    return newViolations;
  }

  getStatuses(): Record<InvariantId, InvariantStatus> {
    return {
      ELECTION_SAFETY: { ...this.statuses.ELECTION_SAFETY },
      LEADER_APPEND_ONLY: { ...this.statuses.LEADER_APPEND_ONLY },
      LOG_MATCHING: { ...this.statuses.LOG_MATCHING },
      LEADER_COMPLETENESS: { ...this.statuses.LEADER_COMPLETENESS },
      STATE_MACHINE_SAFETY: { ...this.statuses.STATE_MACHINE_SAFETY },
    };
  }

  allOk(): boolean {
    return Object.values(this.statuses).every((s) => s.ok);
  }
}
