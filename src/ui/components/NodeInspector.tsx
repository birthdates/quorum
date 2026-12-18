import React from 'react';
import { Power, Pause, Play, X } from 'lucide-react';
import type { NodeSnapshot } from '../../core/index.ts';

interface NodeInspectorProps {
  node: NodeSnapshot;
  onClose: () => void;
  onCrash: () => void;
  onRestart: () => void;
  onPause: () => void;
  onResume: () => void;
}

export const NodeInspector: React.FC<NodeInspectorProps> = ({
  node,
  onClose,
  onCrash,
  onRestart,
  onPause,
  onResume,
}) => {
  const { id, persistent, volatile } = node;
  const pillClass =
    volatile.status === 'crashed'
      ? 'pill-crashed'
      : volatile.status === 'paused'
        ? 'pill-paused'
        : volatile.role === 'leader'
          ? 'pill-leader'
          : volatile.role === 'candidate' || volatile.role === 'pre-candidate'
            ? 'pill-candidate'
            : 'pill-follower';

  return (
    <div className="node-inspector">
      <div className="node-inspector-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <strong className="mono" style={{ fontSize: 14 }}>
            {id}
          </strong>
          <span className={`pill ${pillClass}`}>
            {volatile.status !== 'alive' ? volatile.status.toUpperCase() : volatile.role.toUpperCase()}
          </span>
        </div>
        <button className="btn btn-icon" style={{ height: 22, width: 22 }} onClick={onClose}>
          <X size={13} />
        </button>
      </div>

      <div className="node-kv-grid">
        <span className="node-kv-label">Current Term</span>
        <span className="node-kv-val">{persistent.currentTerm}</span>
        <span className="node-kv-label">Voted For</span>
        <span className="node-kv-val">{persistent.votedFor ?? '—'}</span>
        <span className="node-kv-label">Log Length</span>
        <span className="node-kv-val">{persistent.log.length}</span>
        <span className="node-kv-label">Commit Index</span>
        <span className="node-kv-val">{volatile.commitIndex}</span>
        <span className="node-kv-label">Last Applied</span>
        <span className="node-kv-val">{volatile.lastApplied}</span>
        <span className="node-kv-label">Known Leader</span>
        <span className="node-kv-val">{volatile.leaderId ?? '—'}</span>
        {volatile.role !== 'leader' && (
          <>
            <span className="node-kv-label">Election Timer</span>
            <span className="node-kv-val">
              {volatile.electionTimer}/{volatile.electionTimeout}
            </span>
          </>
        )}
      </div>

      <div className="node-actions">
        {volatile.status === 'crashed' ? (
          <button className="btn btn-success" style={{ flex: 1 }} onClick={onRestart}>
            <Power size={13} />
            Restart Node
          </button>
        ) : (
          <>
            <button className="btn btn-danger" style={{ flex: 1 }} onClick={onCrash}>
              <Power size={13} />
              Crash
            </button>
            {volatile.status === 'paused' ? (
              <button className="btn btn-success" style={{ flex: 1 }} onClick={onResume}>
                <Play size={13} />
                Resume
              </button>
            ) : (
              <button className="btn btn-warn" style={{ flex: 1 }} onClick={onPause}>
                <Pause size={13} />
                GC Pause
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
};
