import { RaftCluster, SCENARIOS, getScenarioById, SeededRng, formatCommand } from '../core/index.ts';

function parseArg(args: string[], flag: string, fallback: string): string {
  const idx = args.indexOf(flag);
  if (idx !== -1 && idx + 1 < args.length) return args[idx + 1];
  return fallback;
}

function hasFlag(args: string[], flag: string): boolean {
  return args.includes(flag);
}

function pad(str: string, len: number): string {
  return str.length >= len ? str.slice(0, len) : str + ' '.repeat(len - str.length);
}

function printBanner(): void {
  console.log('');
  console.log('  ╔══════════════════════════════════════════════════════════════════╗');
  console.log('  ║  QUORUM — Deterministic Raft Consensus Simulator & Fuzz Engine  ║');
  console.log('  ╚══════════════════════════════════════════════════════════════════╝');
  console.log('');
}

function cmdScenarios(): void {
  printBanner();
  console.log('  Available Chaos Scenarios:\n');
  for (const s of SCENARIOS) {
    console.log(`  • ${pad(s.id, 22)} [${pad(s.difficulty, 12)}]  ${s.name} — ${s.subtitle}`);
  }
  console.log('\n  Run: npm run cli -- replay --scenario split-brain --ticks 450\n');
}

function cmdReplay(args: string[]): void {
  const scenarioId = parseArg(args, '--scenario', 'split-brain');
  const ticks = Number.parseInt(parseArg(args, '--ticks', '450'), 10);
  const scenario = getScenarioById(scenarioId);
  if (!scenario) {
    console.error(`Unknown scenario: ${scenarioId}. Run with "scenarios" to list available IDs.`);
    process.exit(1);
  }

  printBanner();
  console.log(`  Scenario : ${scenario.name} (${scenario.id})`);
  console.log(`  Nodes    : ${scenario.nodeCount}   Seed: ${scenario.seed}   Ticks: ${ticks}`);
  console.log(`  Pre-Vote : ${scenario.preVoteEnabled ? 'ENABLED' : 'disabled'}`);
  console.log('  ──────────────────────────────────────────────────────────────────\n');

  const cluster = new RaftCluster({ scenario });
  const violations = cluster.stepMany(ticks);
  const snap = cluster.snapshot();

  console.log('  Key Timeline Events:');
  const important = cluster
    .getEvents()
    .filter((e) => e.category !== 'RPC' || e.summary.includes('Dropped') || e.summary.includes('conflict'))
    .slice(-18);
  for (const evt of important) {
    console.log(`    [t=${String(evt.tick).padStart(3, '0')}] ${pad(evt.category, 9)} ${evt.summary}`);
  }

  console.log('\n  Final Cluster State:');
  console.log('  ┌──────┬───────────────┬──────┬────────┬─────────┬───────────┬─────────────────────┐');
  console.log('  │ Node │ Role          │ Term │ Status │ Log Len │ Committed │ Last Applied KV     │');
  console.log('  ├──────┼───────────────┼──────┼────────┼─────────┼───────────┼─────────────────────┤');
  for (const id of snap.nodeIds) {
    const n = snap.nodes[id];
    const kvPairs = Object.entries(n.kvState)
      .map(([k, v]) => `${k}=${v}`)
      .join(', ');
    console.log(
      `  │ ${pad(id, 4)} │ ${pad(n.volatile.role.toUpperCase(), 13)} │ ${pad(String(n.persistent.currentTerm), 4)} │ ${pad(n.volatile.status, 6)} │ ${pad(String(n.persistent.log.length), 7)} │ ${pad(String(n.volatile.commitIndex), 9)} │ ${pad(kvPairs || '(empty)', 19)} │`,
    );
  }
  console.log('  └──────┴───────────────┴──────┴────────┴─────────┴───────────┴─────────────────────┘');

  console.log('\n  Safety Invariant Audit:');
  for (const inv of Object.values(snap.invariants)) {
    const icon = inv.ok ? 'PASS' : 'FAIL';
    console.log(`    [${icon}] ${pad(inv.name, 22)} (${inv.checksPassed} checks, ${inv.violations} violations)`);
  }

  console.log('\n  Metrics:');
  console.log(
    `    RPCs sent=${snap.metrics.rpcsSent}  delivered=${snap.metrics.rpcsDelivered}  dropped=${snap.metrics.rpcsDropped}`,
  );
  console.log(
    `    Elections=${snap.metrics.electionsStarted}  leaders=${snap.metrics.leadersElected}  commits=${snap.metrics.entriesCommitted}  conflictsResolved=${snap.metrics.conflictsResolved}`,
  );

  if (snap.clientRequests.length > 0) {
    console.log('\n  Client Commands:');
    for (const r of snap.clientRequests.slice().reverse()) {
      console.log(
        `    ${pad(r.id, 7)} ${pad(r.status.toUpperCase(), 10)} ${formatCommand(r.command)}`,
      );
    }
  }

  console.log('');
  if (violations.length > 0 || !cluster.allInvariantsOk()) {
    console.error(`  ERROR: Detected ${violations.length} invariant violation(s)!`);
    process.exit(1);
  }
}

function cmdFuzz(args: string[]): void {
  const nodeCount = Number.parseInt(parseArg(args, '--nodes', '5'), 10);
  const ticks = Number.parseInt(parseArg(args, '--ticks', '3000'), 10);
  const seeds = Number.parseInt(parseArg(args, '--seeds', '10'), 10);
  const dropRate = Number.parseFloat(parseArg(args, '--drop', '0.08'));
  const preVote = hasFlag(args, '--prevote');

  printBanner();
  console.log(`  Chaos Fuzz Matrix: ${seeds} seeds × ${ticks} ticks (${nodeCount} nodes, drop=${(dropRate * 100).toFixed(0)}%, preVote=${preVote})`);
  console.log('  ──────────────────────────────────────────────────────────────────\n');

  let totalRpcs = 0;
  let totalElections = 0;
  let totalCommits = 0;
  let totalViolations = 0;
  let totalChecks = 0;
  const start = Date.now();

  console.log('  ┌───────┬──────────┬───────────┬─────────┬────────────┬────────┐');
  console.log('  │ Seed  │ RPCs     │ Elections │ Commits │ Inv Checks │ Result │');
  console.log('  ├───────┼──────────┼───────────┼─────────┼────────────┼────────┤');

  for (let s = 1; s <= seeds; s++) {
    const seed = 1000 + s * 1337;
    const rng = new SeededRng(seed);
    const cluster = new RaftCluster({
      nodeCount,
      seed,
      raftConfig: { preVoteEnabled: preVote },
      networkConfig: {
        minLatency: 1,
        maxLatency: 6,
        dropRate,
        duplicateRate: 0.05,
        reorderRate: 0.12,
      },
      maxEvents: 50,
      maxSnapshots: 2,
      snapshotInterval: ticks + 1,
    });

    let seedViolations = 0;
    for (let t = 1; t <= ticks; t++) {
      // Periodic chaos injections
      if (t % 95 === 0) {
        const key = `k${rng.int(1, 5)}`;
        const val = `v${rng.int(1, 99)}`;
        cluster.submitCommand({ type: 'SET', key, value: val });
      }
      if (t % 260 === 0) {
        const target = rng.pick(cluster.getNodeIds());
        const roll = rng.next();
        if (roll < 0.45) cluster.crashNode(target);
        else if (roll < 0.75) cluster.pauseNode(target);
        else {
          const all = cluster.getNodeIds();
          const cut = rng.int(1, all.length - 1);
          cluster.applyPartition([all.slice(0, cut), all.slice(cut)]);
        }
      }
      if (t % 260 === 130) {
        cluster.healAllLinks();
        for (const id of cluster.getNodeIds()) {
          cluster.restartNode(id);
          cluster.resumeNode(id);
        }
      }

      const v = cluster.step();
      if (v.length > 0) seedViolations += v.length;
    }

    const snap = cluster.snapshot();
    const checks = Object.values(snap.invariants).reduce((acc, i) => acc + i.checksPassed, 0);
    totalRpcs += snap.metrics.rpcsSent;
    totalElections += snap.metrics.electionsStarted;
    totalCommits += snap.metrics.entriesCommitted;
    totalChecks += checks;
    totalViolations += seedViolations;

    const status = seedViolations === 0 ? 'PASS' : 'FAIL';
    console.log(
      `  │ ${pad(String(seed), 5)} │ ${pad(String(snap.metrics.rpcsSent), 8)} │ ${pad(String(snap.metrics.electionsStarted), 9)} │ ${pad(String(snap.metrics.entriesCommitted), 7)} │ ${pad(String(checks), 10)} │ ${pad(status, 6)} │`,
    );
  }

  console.log('  └───────┴──────────┴───────────┴─────────┴────────────┴────────┘');
  const elapsed = ((Date.now() - start) / 1000).toFixed(2);
  console.log(
    `\n  Summary: ${totalChecks.toLocaleString()} invariant checks across ${seeds * ticks} ticks in ${elapsed}s`,
  );
  console.log(
    `  Totals : RPCs=${totalRpcs.toLocaleString()}  Elections=${totalElections}  Commits=${totalCommits}  Violations=${totalViolations}\n`,
  );

  if (totalViolations > 0) {
    process.exit(1);
  }
}

const [, , subcommand = 'scenarios', ...rest] = process.argv;

switch (subcommand) {
  case 'scenarios':
    cmdScenarios();
    break;
  case 'replay':
    cmdReplay(rest);
    break;
  case 'fuzz':
    cmdFuzz(rest);
    break;
  default:
    console.log('Usage: quorum <scenarios | replay | fuzz> [options]');
    process.exit(1);
}
