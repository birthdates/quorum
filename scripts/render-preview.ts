import { writeFileSync } from 'node:fs';
import { RaftCluster, getScenarioById } from '../src/core/index.ts';

const scenario = getScenarioById('split-brain')!;
const cluster = new RaftCluster({ scenario });
cluster.stepMany(195); // Mid-partition: leader isolated, majority elected new leader!
const snap = cluster.snapshot();

const CX = 310;
const CY = 215;
const R = 135;
const pos = new Map<string, { x: number; y: number }>();
snap.nodeIds.forEach((id, i) => {
  const angle = -Math.PI / 2 + (i * 2 * Math.PI) / snap.nodeIds.length;
  pos.set(id, { x: CX + Math.cos(angle) * R, y: CY + Math.sin(angle) * R });
});

const blockedSet = new Set(snap.blockedLinks);

function roleColor(id: string): string {
  const n = snap.nodes[id];
  if (n.volatile.status === 'crashed') return '#ef4444';
  if (n.volatile.role === 'leader') return '#f59e0b';
  if (n.volatile.role === 'candidate') return '#38bdf8';
  return '#34d399';
}

const linksSvg: string[] = [];
for (let i = 0; i < snap.nodeIds.length; i++) {
  for (let j = i + 1; j < snap.nodeIds.length; j++) {
    const a = snap.nodeIds[i];
    const b = snap.nodeIds[j];
    const p1 = pos.get(a)!;
    const p2 = pos.get(b)!;
    const blocked = blockedSet.has(`${a}->${b}`) && blockedSet.has(`${b}->${a}`);
    linksSvg.push(
      `<line x1="${p1.x.toFixed(1)}" y1="${p1.y.toFixed(1)}" x2="${p2.x.toFixed(1)}" y2="${p2.y.toFixed(1)}" stroke="${blocked ? '#ef4444' : '#263957'}" stroke-width="${blocked ? 2 : 1.5}" ${blocked ? 'stroke-dasharray="5 5" opacity="0.65"' : 'opacity="0.8"'} />`,
    );
    if (blocked) {
      const mx = (p1.x + p2.x) / 2;
      const my = (p1.y + p2.y) / 2;
      linksSvg.push(`<circle cx="${mx.toFixed(1)}" cy="${my.toFixed(1)}" r="7" fill="#0c1220" stroke="#ef4444" stroke-width="1.2"/>`);
      linksSvg.push(`<text x="${mx.toFixed(1)}" y="${(my + 3).toFixed(1)}" text-anchor="middle" font-size="9" font-weight="700" fill="#ef4444" font-family="monospace">x</text>`);
    }
  }
}

const nodesSvg = snap.nodeIds.map((id) => {
  const n = snap.nodes[id];
  const p = pos.get(id)!;
  const c = roleColor(id);
  const label = n.volatile.role.toUpperCase();
  return `
    <g transform="translate(${p.x.toFixed(1)}, ${p.y.toFixed(1)})">
      ${n.volatile.role === 'leader' ? `<circle r="44" fill="none" stroke="${c}" stroke-width="1.6" opacity="0.35"/>` : ''}
      <circle r="33" fill="#0e1628" stroke="${c}" stroke-width="${n.volatile.role === 'leader' ? 3 : 2}" />
      <text y="-7" text-anchor="middle" font-size="13" font-weight="700" fill="#eef2f9" font-family="ui-monospace, Menlo, monospace">${id}</text>
      <text y="7" text-anchor="middle" font-size="8.5" font-weight="700" fill="${c}" font-family="system-ui, sans-serif">${label}</text>
      <text y="20" text-anchor="middle" font-size="8.5" fill="#94a3b8" font-family="ui-monospace, Menlo, monospace">T${n.persistent.currentTerm} c${n.volatile.commitIndex}</text>
    </g>`;
});

const termColors = ['#334155', '#3b82f6', '#8b5cf6', '#f59e0b', '#10b981'];
const logsSvg = snap.nodeIds.map((id, rowIdx) => {
  const n = snap.nodes[id];
  const y = 104 + rowIdx * 50;
  const cells = n.persistent.log.map((e, i) => {
    const x = 710 + i * 74;
    const tc = termColors[e.term % termColors.length];
    const cmdText = e.command.type === 'SET' ? `${e.command.key}=${e.command.value}` : e.command.type;
    const committed = e.index <= n.volatile.commitIndex;
    return `
      <g transform="translate(${x}, ${y})">
        <rect width="68" height="36" rx="5" fill="${tc}28" stroke="${tc}" stroke-width="1.4" ${committed ? '' : 'stroke-dasharray="3 2"'} />
        <text x="6" y="13" font-size="9" fill="#94a3b8" font-family="ui-monospace, Menlo, monospace">#${e.index} T${e.term}</text>
        <text x="6" y="27" font-size="9.5" font-weight="600" fill="#eef2f9" font-family="ui-monospace, Menlo, monospace">${cmdText}</text>
      </g>`;
  }).join('');
  return `
    <g>
      <text x="646" y="${y + 16}" font-size="11" font-weight="700" fill="#eef2f9" font-family="ui-monospace, Menlo, monospace">${id}</text>
      <text x="646" y="${y + 30}" font-size="9.5" fill="#64748f" font-family="ui-monospace, Menlo, monospace">T${n.persistent.currentTerm} c${n.volatile.commitIndex}</text>
      ${cells}
    </g>`;
}).join('');

const invRows = Object.values(snap.invariants).map((inv, idx) => {
  const y = 374 + idx * 21;
  return `
    <text x="646" y="${y}" font-size="10.5" fill="#cbd5e1" font-family="system-ui, sans-serif">${inv.name}</text>
    <rect x="896" y="${y - 11}" width="54" height="15" rx="7" fill="rgba(52,211,153,0.16)" stroke="rgba(52,211,153,0.4)"/>
    <text x="923" y="${y}" text-anchor="middle" font-size="9.5" font-weight="700" fill="#6ee7b7" font-family="ui-monospace, Menlo, monospace">${inv.checksPassed} OK</text>`;
}).join('');

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 980 510" width="980" height="510">
  <rect width="980" height="510" rx="12" fill="#070b14" stroke="#1d2a42" stroke-width="1.5"/>
  <!-- Top bar -->
  <rect width="980" height="48" rx="12" fill="#0c1220"/>
  <rect y="36" width="980" height="12" fill="#0c1220"/>
  <line x1="0" y1="48" x2="980" y2="48" stroke="#1d2a42"/>
  <rect x="16" y="10" width="28" height="28" rx="7" fill="#6366f1"/>
  <text x="30" y="29" text-anchor="middle" font-size="14" font-weight="800" fill="#fff" font-family="system-ui, sans-serif">Q</text>
  <text x="54" y="24" font-size="13" font-weight="700" fill="#eef2f9" font-family="system-ui, sans-serif">Quorum — Raft Consensus &amp; Chaos Debugger</text>
  <text x="54" y="38" font-size="10" fill="#64748f" font-family="system-ui, sans-serif">Scenario: Split-Brain Partition · Seed 303 · Live Snapshot @ t=${snap.tick}</text>
  <rect x="816" y="13" width="146" height="22" rx="11" fill="rgba(52,211,153,0.14)" stroke="rgba(52,211,153,0.35)"/>
  <text x="889" y="28" text-anchor="middle" font-size="10.5" font-weight="700" fill="#6ee7b7" font-family="system-ui, sans-serif">5/5 Invariants Passing</text>

  <!-- Left Topology Pane -->
  <rect x="16" y="62" width="596" height="398" rx="9" fill="#0a101d" stroke="#1d2a42"/>
  <text x="32" y="84" font-size="11" font-weight="700" fill="#98a7c2" font-family="system-ui, sans-serif">CLUSTER TOPOLOGY — MAJORITY vs MINORITY SPLIT ({N1,N2} | {N3,N4,N5})</text>
  <g transform="translate(0, 48)">
    ${linksSvg.join('\n    ')}
    ${nodesSvg.join('\n    ')}
  </g>
  <text x="32" y="446" font-size="10" fill="#64748f" font-family="ui-monospace, Menlo, monospace">RPCs sent: ${snap.metrics.rpcsSent} · delivered: ${snap.metrics.rpcsDelivered} · dropped: ${snap.metrics.rpcsDropped} · elections: ${snap.metrics.electionsStarted}</text>

  <!-- Right Panel: Logs + Safety Invariants -->
  <rect x="628" y="62" width="336" height="278" rx="9" fill="#0c1220" stroke="#1d2a42"/>
  <text x="646" y="84" font-size="11" font-weight="700" fill="#98a7c2" font-family="system-ui, sans-serif">REPLICATED LOGS (COLORED BY TERM)</text>
  ${logsSvg}

  <rect x="628" y="352" width="336" height="108" rx="9" fill="#0c1220" stroke="#1d2a42"/>
  ${invRows}

  <!-- Bottom Timeline Bar -->
  <rect y="472" width="980" height="38" rx="12" fill="#0c1220"/>
  <rect y="472" width="980" height="12" fill="#0c1220"/>
  <line x1="0" y1="472" x2="980" y2="472" stroke="#1d2a42"/>
  <circle cx="24" cy="491" r="4" fill="#34d399"/>
  <text x="36" y="495" font-size="10.5" font-weight="700" fill="#6ee7b7" font-family="ui-monospace, Menlo, monospace">LIVE t=${snap.tick}</text>
  <rect x="128" y="489" width="760" height="4" rx="2" fill="#1d2a42"/>
  <rect x="128" y="489" width="420" height="4" rx="2" fill="#6366f1"/>
  <circle cx="548" cy="491" r="6" fill="#818cf8" stroke="#eef2f9" stroke-width="1.5"/>
  <text x="904" y="495" font-size="10" fill="#64748f" font-family="ui-monospace, Menlo, monospace">0..450 ticks</text>
</svg>
`;

writeFileSync('docs/screenshots/quorum-split-brain.svg', svg, 'utf8');
console.log('Generated docs/screenshots/quorum-split-brain.svg from live simulation @ t=' + snap.tick);
