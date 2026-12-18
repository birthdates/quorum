import React from 'react';
import { ShieldCheck, ShieldAlert } from 'lucide-react';
import type { ClusterSnapshot, NetworkConfig, NodeId } from '../../core/index.ts';

interface ChaosPanelProps {
  snapshot: ClusterSnapshot;
  onUpdateNetwork: (partial: Partial<NetworkConfig>) => void;
  onToggleDirectedLink: (from: NodeId, to: NodeId) => void;
  onHealAll: () => void;
  onIsolateLeader: () => void;
  onMajoritySplit: () => void;
}

export const ChaosPanel: React.FC<ChaosPanelProps> = ({
  snapshot,
  onUpdateNetwork,
  onToggleDirectedLink,
  onHealAll,
  onIsolateLeader,
  onMajoritySplit,
}) => {
  const { nodeIds, blockedLinks, networkConfig, invariants } = snapshot;
  const blockedSet = new Set(blockedLinks);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {/* Safety Invariants */}
      <div className="section-card">
        <div className="section-title">
          <span>Formal Safety Invariants</span>
          <span className="mono" style={{ color: '#6ee7b7' }}>
            Live Check
          </span>
        </div>
        {Object.values(invariants).map((inv) => (
          <div key={inv.id} className="invariant-row">
            <div>
              <div style={{ fontSize: 12, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
                {inv.ok ? (
                  <ShieldCheck size={13} color="#34d399" />
                ) : (
                  <ShieldAlert size={13} color="#ef4444" />
                )}
                {inv.name}
              </div>
              <div style={{ fontSize: 10.5, color: 'var(--text-muted)', marginTop: 2 }}>
                {inv.description}
              </div>
            </div>
            <span className={`pill ${inv.ok ? 'pill-ok' : 'pill-fail'} mono`}>
              {inv.checksPassed}
            </span>
          </div>
        ))}
      </div>

      {/* Network Chaos Sliders */}
      <div className="section-card">
        <div className="section-title">Network Fault Injection</div>

        <div className="slider-row">
          <div className="slider-label">
            <span>Packet Drop Rate</span>
            <span className="mono">{Math.round(networkConfig.dropRate * 100)}%</span>
          </div>
          <input
            type="range"
            min={0}
            max={0.5}
            step={0.01}
            value={networkConfig.dropRate}
            onChange={(e) => onUpdateNetwork({ dropRate: parseFloat(e.target.value) })}
          />
        </div>

        <div className="slider-row">
          <div className="slider-label">
            <span>Message Reorder Rate</span>
            <span className="mono">{Math.round(networkConfig.reorderRate * 100)}%</span>
          </div>
          <input
            type="range"
            min={0}
            max={0.5}
            step={0.01}
            value={networkConfig.reorderRate}
            onChange={(e) => onUpdateNetwork({ reorderRate: parseFloat(e.target.value) })}
          />
        </div>

        <div className="slider-row">
          <div className="slider-label">
            <span>Packet Duplicate Rate</span>
            <span className="mono">{Math.round(networkConfig.duplicateRate * 100)}%</span>
          </div>
          <input
            type="range"
            min={0}
            max={0.4}
            step={0.01}
            value={networkConfig.duplicateRate}
            onChange={(e) => onUpdateNetwork({ duplicateRate: parseFloat(e.target.value) })}
          />
        </div>

        <div className="slider-row">
          <div className="slider-label">
            <span>Max Link Latency</span>
            <span className="mono">{networkConfig.maxLatency} ticks</span>
          </div>
          <input
            type="range"
            min={2}
            max={16}
            step={1}
            value={networkConfig.maxLatency}
            onChange={(e) => onUpdateNetwork({ maxLatency: parseInt(e.target.value, 10) })}
          />
        </div>
      </div>

      {/* Partition Matrix */}
      <div className="section-card">
        <div className="section-title">
          <span>Directional Partition Matrix</span>
          <span className="mono">{blockedLinks.length} blocked</span>
        </div>

        <div style={{ display: 'flex', gap: 6, marginBottom: 10 }}>
          <button className="btn btn-outline" style={{ flex: 1, fontSize: 11 }} onClick={onIsolateLeader}>
            Isolate Leader
          </button>
          <button className="btn btn-outline" style={{ flex: 1, fontSize: 11 }} onClick={onMajoritySplit}>
            2 | 3 Split
          </button>
          <button className="btn btn-success" style={{ flex: 1, fontSize: 11 }} onClick={onHealAll}>
            Heal All
          </button>
        </div>

        <div
          className="partition-grid"
          style={{ gridTemplateColumns: `34px repeat(${nodeIds.length}, 1fr)` }}
        >
          <div />
          {nodeIds.map((to) => (
            <div
              key={`h-${to}`}
              style={{ textAlign: 'center', fontSize: 10, color: 'var(--text-muted)', paddingBottom: 2 }}
            >
              {to}
            </div>
          ))}

          {nodeIds.map((from) => (
            <React.Fragment key={`r-${from}`}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  fontSize: 10,
                  color: 'var(--text-muted)',
                }}
              >
                {from}→
              </div>
              {nodeIds.map((to) => {
                if (from === to) {
                  return (
                    <div key={`${from}-${to}`} className="matrix-cell diag">
                      ·
                    </div>
                  );
                }
                const blocked = blockedSet.has(`${from}->${to}`);
                return (
                  <button
                    key={`${from}-${to}`}
                    className={`matrix-cell ${blocked ? 'blocked' : 'open'}`}
                    onClick={() => onToggleDirectedLink(from, to)}
                    title={`${from} → ${to}: ${blocked ? 'BLOCKED (click to restore)' : 'OPEN (click to drop)'}`}
                  >
                    {blocked ? '✕' : '✓'}
                  </button>
                );
              })}
            </React.Fragment>
          ))}
        </div>
      </div>
    </div>
  );
};
