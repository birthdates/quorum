# Quorum

> Deterministic **Raft consensus simulator**, **chaos fault-injection studio**, **formal safety invariant checker**, and **interactive visual debugger**.

[![CI](https://github.com/birthdates/quorum/actions/workflows/ci.yml/badge.svg)](https://github.com/birthdates/quorum/actions/workflows/ci.yml)
[![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178c6.svg)](https://www.typescriptlang.org/)

![Quorum Split-Brain Partition Preview](docs/screenshots/quorum-split-brain.svg)

*Rendered directly from a live deterministic `RaftCluster` snapshot of the `split-brain` scenario.*

---

## Why Quorum?

Distributed consensus bugs rarely show up in happy-path unit tests. They hide in asymmetric link drops, stop-the-world GC pauses, reordered `AppendEntries` RPCs, and minority partitions rejoining with inflated terms.

**Quorum** makes those failure modes observable, reproducible, and testable:

- **Deterministic Raft Engine (`src/core/`)** — Zero-DOM, pure TypeScript implementation of leader election, log replication, log up-to-date checks (§5.4.1), leader commit rules (§5.4.2), fast-backup conflict resolution, and the **Pre-Vote extension** (§9.6).
- **Discrete-Event Chaos Network** — Seeded PRNG (Mulberry32) drives configurable latency jitter, packet loss, message duplication, reordering, crash/restart (preserving persistent `currentTerm`, `votedFor`, and `log`), GC pauses, and **asymmetric directional link blocking**.
- **5 Continuous Formal Safety Invariants** — Verified on every single tick in both the browser UI and headless CLI fuzzer:
  1. **Election Safety** — At most one leader per term
  2. **Leader Append-Only** — Leaders never overwrite or truncate their own logs
  3. **Log Matching** — Matching `(index, term)` guarantees identical log prefixes
  4. **Leader Completeness** — Committed entries survive into all higher-term leaders
  5. **State Machine Safety** — No two nodes ever apply divergent commands at the same index
- **Interactive Visual Debugger (`src/ui/`)** — Dark-mode precision topology canvas with animated RPC packets, election-timeout radial rings, click-to-cut links, a directional partition matrix, side-by-side color-coded replicated logs, an interactive `SET`/`CAS`/`DEL` client console, filterable trace logs, and a **time-travel snapshot scrubber**.
- **Headless CLI & Multi-Seed Fuzzer (`src/cli/`)** — Runs thousands of randomized chaos ticks across dozens of seeds in milliseconds for CI verification.

---

## Curated Chaos Scenarios

| Scenario ID | Difficulty | What It Demonstrates |
| --- | --- | --- |
| `healthy-replication` | Core | Baseline leader election and `SET`/`CAS` replication across 5 nodes |
| `leader-crash` | Core | Leader crash failover, new-term election, and persistent log catch-up on restart |
| `split-brain` | Intermediate | Majority vs. minority partition (`{N1,N2} \| {N3,N4,N5}`), safe step-down on heal |
| `asymmetric-drop` | Intermediate | One-way directional link loss (`N2→N1`, `N3→N1`) |
| `gc-pause-storm` | Intermediate | Stop-the-world leader freeze and clean step-down upon wake |
| `prevote-shield` | Chaos | Pre-Vote (§9.6) preventing isolated follower term inflation |
| `chaos-gauntlet` | Chaos | 15% packet drop, 20% reordering, and 10% duplication simultaneously |

---

## Headless CLI Output

```text
$ npm run cli -- fuzz --nodes 5 --ticks 2000 --seeds 6

  ╔══════════════════════════════════════════════════════════════════╗
  ║  QUORUM — Deterministic Raft Consensus Simulator & Fuzz Engine  ║
  ╚══════════════════════════════════════════════════════════════════╝

  Chaos Fuzz Matrix: 6 seeds × 2000 ticks (5 nodes, drop=8%, preVote=false)
  ──────────────────────────────────────────────────────────────────

  ┌───────┬──────────┬───────────┬─────────┬────────────┬────────┐
  │ Seed  │ RPCs     │ Elections │ Commits │ Inv Checks │ Result │
  ├───────┼──────────┼───────────┼─────────┼────────────┼────────┤
  │ 2337  │ 1779     │ 24        │ 124     │ 9448       │ PASS   │
  │ 3674  │ 1794     │ 17        │ 133     │ 9796       │ PASS   │
  │ 5011  │ 1805     │ 14        │ 137     │ 9846       │ PASS   │
  │ 6348  │ 1816     │ 14        │ 139     │ 9692       │ PASS   │
  │ 7685  │ 1851     │ 5         │ 153     │ 9794       │ PASS   │
  │ 9022  │ 1900     │ 6         │ 104     │ 10554      │ PASS   │
  └───────┴──────────┴───────────┴─────────┴────────────┴────────┘

  Summary: 59,130 invariant checks across 12000 ticks in 0.08s
  Totals : RPCs=10,945  Elections=80  Commits=790  Violations=0
```

---

## Quick Start

```bash
# Install dependencies
npm install

# Launch the interactive web debugger
npm run dev

# Run the test suite with V8 coverage
npm run test:coverage

# Typecheck and build the production bundle
npm run build

# Run headless CLI scenarios & chaos fuzzer
npm run cli -- scenarios
npm run cli -- replay --scenario split-brain --ticks 450
npm run cli -- fuzz --nodes 5 --ticks 3500 --seeds 12 --drop 0.1
```

---

## Architecture

```mermaid
flowchart LR
  UI["React Visual Debugger (src/ui)"] --> Cluster["RaftCluster Orchestrator (src/core/cluster.ts)"]
  CLI["Headless CLI & Fuzzer (src/cli)"] --> Cluster
  Cluster --> Nodes["RaftNode State Machines (raftNode.ts)"]
  Cluster --> Net["Discrete-Event Network (network.ts)"]
  Cluster --> Inv["Formal Invariant Checker (invariants.ts)"]
  Nodes --> SM["KV State Machine (stateMachine.ts)"]
  Cluster --> PRNG["Seeded Mulberry32 PRNG (prng.ts)"]
```

For a deeper walkthrough of the tick lifecycle, fast-backup conflict resolution, and Pre-Vote implementation, see [docs/architecture.md](docs/architecture.md).

---

## Testing & Verification

Quorum's test suite (`src/__tests__/`) covers PRNG determinism, KV state machine semantics, leader election & failover, log replication & catch-up, split-brain & asymmetric partitions, Pre-Vote term stability, explicit invariant violation detection, and multi-seed chaos fuzzing.

- **22/22 unit & invariant tests passing**
- **~93% line coverage** across `src/core/`
- **GitHub Actions CI** (`.github/workflows/ci.yml`) runs strict `tsc --noEmit`, `vitest run --coverage`, `vite build`, headless scenario replays, and multi-seed chaos fuzzing on every push and PR.

---

## License

Quorum is free software licensed under the **GNU General Public License v3.0 (GPL-3.0)**. See [LICENSE](LICENSE) for the full license text.
