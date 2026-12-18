import React, { useState } from 'react';
import { Send } from 'lucide-react';
import type { ClusterSnapshot, CommandOp } from '../../core/index.ts';
import { formatCommand } from '../../core/index.ts';

interface ClientPanelProps {
  snapshot: ClusterSnapshot;
  onSubmitCommand: (cmd: CommandOp) => void;
}

export const ClientPanel: React.FC<ClientPanelProps> = ({ snapshot, onSubmitCommand }) => {
  const [op, setOp] = useState<'SET' | 'DEL' | 'CAS'>('SET');
  const [key, setKey] = useState('color');
  const [value, setValue] = useState('cobalt');
  const [expected, setExpected] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!key.trim()) return;
    if (op === 'SET') {
      onSubmitCommand({ type: 'SET', key: key.trim(), value: value.trim() });
    } else if (op === 'DEL') {
      onSubmitCommand({ type: 'DEL', key: key.trim() });
    } else {
      onSubmitCommand({
        type: 'CAS',
        key: key.trim(),
        expected: expected.trim(),
        value: value.trim(),
      });
    }
  };

  // Pick leader KV state if available, otherwise highest commitIndex node
  const bestNode =
    snapshot.nodeIds
      .map((id) => snapshot.nodes[id])
      .sort((a, b) => b.volatile.lastApplied - a.volatile.lastApplied)[0] ?? null;

  const kvEntries = bestNode ? Object.entries(bestNode.kvState) : [];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div className="section-card">
        <div className="section-title">Submit Client Command</div>
        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ display: 'flex', gap: 6 }}>
            <select
              className="select-input mono"
              value={op}
              onChange={(e) => setOp(e.target.value as 'SET' | 'DEL' | 'CAS')}
              style={{ width: 80 }}
            >
              <option value="SET">SET</option>
              <option value="CAS">CAS</option>
              <option value="DEL">DEL</option>
            </select>
            <input
              className="text-input mono"
              placeholder="key"
              value={key}
              onChange={(e) => setKey(e.target.value)}
              style={{ flex: 1 }}
            />
            {op === 'CAS' && (
              <input
                className="text-input mono"
                placeholder="expected"
                value={expected}
                onChange={(e) => setExpected(e.target.value)}
                style={{ width: 80 }}
              />
            )}
            {op !== 'DEL' && (
              <input
                className="text-input mono"
                placeholder="value"
                value={value}
                onChange={(e) => setValue(e.target.value)}
                style={{ flex: 1 }}
              />
            )}
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            <button type="submit" className="btn btn-primary" style={{ flex: 1 }}>
              <Send size={13} />
              Send to Leader
            </button>
            <button
              type="button"
              className="btn btn-outline"
              onClick={() =>
                onSubmitCommand({
                  type: 'SET',
                  key: `k${Math.floor(Math.random() * 9) + 1}`,
                  value: `v${Math.floor(Math.random() * 99)}`,
                })
              }
            >
              Random Write
            </button>
          </div>
        </form>
      </div>

      <div className="section-card">
        <div className="section-title">
          <span>Committed KV State</span>
          <span className="mono">{bestNode ? `${bestNode.id} (applied=${bestNode.volatile.lastApplied})` : '—'}</span>
        </div>
        {kvEntries.length === 0 ? (
          <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>No keys committed yet.</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {kvEntries.map(([k, v]) => (
              <div
                key={k}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  padding: '5px 8px',
                  borderRadius: 5,
                  background: 'var(--bg-panel)',
                  border: '1px solid var(--border)',
                  fontFamily: 'var(--font-mono)',
                  fontSize: 11,
                }}
              >
                <span style={{ color: '#7dd3fc' }}>{k}</span>
                <span style={{ color: '#6ee7b7' }}>{v}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="section-card">
        <div className="section-title">
          <span>Recent Client Requests</span>
          <span className="mono">{snapshot.clientRequests.length}</span>
        </div>
        {snapshot.clientRequests.length === 0 ? (
          <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
            Submit a command or play a scenario to see linearizable tracking.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {snapshot.clientRequests.slice(0, 14).map((req) => (
              <div
                key={req.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  padding: '5px 8px',
                  borderRadius: 5,
                  background: 'var(--bg-panel)',
                  border: '1px solid var(--border)',
                  fontSize: 11,
                }}
              >
                <span className="mono" style={{ color: 'var(--text-primary)' }}>
                  {formatCommand(req.command)}
                </span>
                <span
                  className={`pill ${
                    req.status === 'applied'
                      ? 'pill-ok'
                      : req.status === 'failed'
                        ? 'pill-fail'
                        : 'pill-candidate'
                  }`}
                >
                  {req.status.toUpperCase()}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
