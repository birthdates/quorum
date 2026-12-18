import React from 'react';
import type { ClusterSnapshot } from '../../core/index.ts';
import { formatCommand } from '../../core/index.ts';

interface LogsPanelProps {
  snapshot: ClusterSnapshot;
  selectedNodeId: string | null;
  onSelectNode: (id: string) => void;
}

const TERM_COLORS = [
  '#334155',
  '#3b82f6',
  '#8b5cf6',
  '#f59e0b',
  '#10b981',
  '#ec4899',
  '#06b6d4',
  '#f97316',
];

function termBg(term: number): string {
  const c = TERM_COLORS[term % TERM_COLORS.length];
  return `${c}26`;
}

function termBorder(term: number): string {
  return TERM_COLORS[term % TERM_COLORS.length];
}

export const LogsPanel: React.FC<LogsPanelProps> = ({ snapshot, selectedNodeId, onSelectNode }) => {
  const maxLen = Math.max(
    1,
    ...snapshot.nodeIds.map((id) => snapshot.nodes[id].persistent.log.length),
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div className="section-card">
        <div className="section-title">
          <span>Replicated Logs</span>
          <span className="mono">max idx={maxLen}</span>
        </div>

        <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 8 }}>
          Solid border = committed · dashed = uncommitted · green underline = applied to KV state machine.
        </div>

        {snapshot.nodeIds.map((id) => {
          const node = snapshot.nodes[id];
          const isLeader = node.volatile.role === 'leader' && node.volatile.status === 'alive';
          const isSelected = selectedNodeId === id;

          return (
            <div
              key={id}
              className="log-row"
              onClick={() => onSelectNode(id)}
              style={{
                cursor: 'pointer',
                background: isSelected ? 'rgba(99, 102, 241, 0.08)' : undefined,
                borderRadius: 6,
                paddingLeft: 4,
              }}
            >
              <div className="log-node-badge">
                <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                  <strong className="mono" style={{ fontSize: 12 }}>
                    {id}
                  </strong>
                  {isLeader && (
                    <span
                      style={{
                        width: 6,
                        height: 6,
                        borderRadius: '50%',
                        background: '#f59e0b',
                      }}
                    />
                  )}
                </div>
                <span className="mono" style={{ fontSize: 10, color: 'var(--text-muted)' }}>
                  T{node.persistent.currentTerm} · c{node.volatile.commitIndex}
                </span>
              </div>

              <div className="log-cells">
                {node.persistent.log.length === 0 ? (
                  <span style={{ fontSize: 11, color: 'var(--text-muted)', fontStyle: 'italic' }}>
                    (empty log)
                  </span>
                ) : (
                  node.persistent.log.map((entry) => {
                    const committed = entry.index <= node.volatile.commitIndex;
                    const applied = entry.index <= node.volatile.lastApplied;
                    return (
                      <div
                        key={`${id}-${entry.index}-${entry.term}`}
                        className={`log-cell ${committed ? '' : 'uncommitted'} ${applied ? 'applied' : ''}`}
                        style={{
                          background: termBg(entry.term),
                          borderColor: termBorder(entry.term),
                        }}
                        title={`#${entry.index} (Term ${entry.term}) — ${formatCommand(entry.command)} [${committed ? 'COMMITTED' : 'UNCOMMITTED'}]`}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--text-secondary)' }}>
                          <span>#{entry.index}</span>
                          <span>T{entry.term}</span>
                        </div>
                        <div
                          style={{
                            color: 'var(--text-primary)',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                            maxWidth: 74,
                          }}
                        >
                          {entry.command.type === 'SET'
                            ? `${entry.command.key}=${entry.command.value}`
                            : entry.command.type}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Leader replication progress */}
      {(() => {
        const leaderId = snapshot.nodeIds.find(
          (id) =>
            snapshot.nodes[id].volatile.role === 'leader' &&
            snapshot.nodes[id].volatile.status === 'alive',
        );
        if (!leaderId) return null;
        const leader = snapshot.nodes[leaderId];
        return (
          <div className="section-card">
            <div className="section-title">
              <span>Leader {leaderId} Replication Cursors</span>
              <span className="mono">Term {leader.persistent.currentTerm}</span>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 8 }}>
              {snapshot.nodeIds
                .filter((id) => id !== leaderId)
                .map((peer) => (
                  <div
                    key={peer}
                    style={{
                      padding: '6px 8px',
                      borderRadius: 6,
                      background: 'var(--bg-panel)',
                      border: '1px solid var(--border)',
                      display: 'flex',
                      justifyContent: 'space-between',
                      fontSize: 11,
                      fontFamily: 'var(--font-mono)',
                    }}
                  >
                    <span style={{ color: 'var(--text-secondary)' }}>{peer}</span>
                    <span>
                      m={leader.volatile.matchIndex[peer] ?? 0} · n={leader.volatile.nextIndex[peer] ?? 1}
                    </span>
                  </div>
                ))}
            </div>
          </div>
        );
      })()}
    </div>
  );
};
