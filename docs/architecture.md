# Architecture Overview

Quorum is structured around a strict separation between the **deterministic consensus engine** (`src/core/`), the **headless CLI & invariant fuzzer** (`src/cli/`), and the **interactive React visual debugger** (`src/ui/`).

## Design Principles

1. **Zero DOM / I/O coupling in `src/core/`** — Every state transition, timer tick, RPC delivery, and invariant check is pure TypeScript and runs identically inside Node.js (Vitest, CLI, CI fuzzing) and the browser.
2. **Deterministic Replay via Seeded PRNG** — All randomness (election timeout jitter, network latency, packet drops, reordering, duplication) flows through `SeededRng` (Mulberry32). Re-running the same seed reproduces the exact same execution trace tick-for-tick.
3. **Continuous Formal Verification** — Every simulation tick calls `InvariantChecker.verify()`, asserting all five canonical Raft safety properties (Ongaro & Ousterhout, Figure 3):
   - **Election Safety**
   - **Leader Append-Only**
   - **Log Matching**
   - **Leader Completeness**
   - **State Machine Safety**

## Module Layout

| Path | Responsibility |
| --- | --- |
| `src/core/prng.ts` | Deterministic Mulberry32 PRNG with state save/restore |
| `src/core/stateMachine.ts` | Replicated KV store supporting `SET`, `DEL`, `CAS`, and `NOOP` |
| `src/core/raftNode.ts` | Complete Raft node state machine + fast-backup conflict optimization + Pre-Vote (§9.6) |
| `src/core/network.ts` | Discrete-event network simulator with directional link blocking, jitter, drops, duplication, and reordering |
| `src/core/invariants.ts` | Runtime verifier for all 5 canonical Raft safety invariants |
| `src/core/cluster.ts` | Orchestrator managing nodes, network, snapshots for time-travel scrubbing, events, and JSON trace export |
| `src/core/scenarios.ts` | 7 curated fault-injection scenarios |
| `src/cli/index.ts` | Headless CLI for `scenarios`, `replay`, and multi-seed `fuzz` audits |
| `src/ui/` | Interactive React visual debugger with animated SVG topology, log inspector, client KV console, event trace, and chaos matrix |

## Simulation Tick Lifecycle

On each call to `RaftCluster.step()`:

1. **Scenario scheduler** fires any scripted actions whose `atTick <= tick`.
2. **Network drain** pops all in-flight RPCs with `deliverTick <= tick`, routing dropped/blocked messages to metrics/events and delivering live messages to their target `RaftNode`.
3. **Node ticks** advance election timers (followers/pre-candidates/candidates) or heartbeat timers (leaders), and apply newly committed entries to each node's `KVStateMachine`.
4. **Invariant audit** verifies all 5 safety properties across the full cluster snapshot.
5. **Snapshot capture** periodically stores an immutable `ClusterSnapshot` in the ring buffer for instant timeline scrubbing.

## Protocol Extensions

- **Fast-backup conflict optimization** (§5.3): `AppendEntriesReply` carries `conflictIndex` and `conflictTerm`, allowing a leader to skip entire mismatched terms in a single RTT instead of decrementing `nextIndex` one entry at a time.
- **Pre-Vote extension** (§9.6): When enabled, partitioned followers probe peers with `preVote: true` RPCs without incrementing `currentTerm` or resetting `votedFor`, preventing disruptive term inflation when they rejoin a healthy quorum.
