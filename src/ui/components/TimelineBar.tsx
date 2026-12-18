import React from 'react';
import { History, Radio } from 'lucide-react';
import type { ClusterSnapshot } from '../../core/index.ts';

interface TimelineBarProps {
  snapshots: ClusterSnapshot[];
  scrubIndex: number | null;
  onScrub: (index: number | null) => void;
}

export const TimelineBar: React.FC<TimelineBarProps> = ({ snapshots, scrubIndex, onScrub }) => {
  const maxIdx = Math.max(0, snapshots.length - 1);
  const currentIdx = scrubIndex ?? maxIdx;
  const isLive = scrubIndex === null || scrubIndex === maxIdx;
  const currentTick = snapshots[currentIdx]?.tick ?? 0;

  return (
    <footer className="timeline-bar">
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 118 }}>
        {isLive ? (
          <>
            <Radio size={13} color="#34d399" />
            <span style={{ fontSize: 11, fontWeight: 600, color: '#6ee7b7' }}>LIVE</span>
          </>
        ) : (
          <>
            <History size={13} color="#fcd34d" />
            <span style={{ fontSize: 11, fontWeight: 600, color: '#fcd34d' }}>REPLAY</span>
          </>
        )}
        <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
          t={currentTick}
        </span>
      </div>

      <div className="timeline-track">
        <span className="mono" style={{ fontSize: 10, color: 'var(--text-muted)' }}>
          t={snapshots[0]?.tick ?? 0}
        </span>
        <input
          type="range"
          min={0}
          max={maxIdx}
          value={currentIdx}
          onChange={(e) => {
            const idx = Number(e.target.value);
            onScrub(idx >= maxIdx ? null : idx);
          }}
        />
        <span className="mono" style={{ fontSize: 10, color: 'var(--text-muted)' }}>
          t={snapshots[maxIdx]?.tick ?? 0}
        </span>
      </div>

      {!isLive && (
        <button className="btn btn-success" style={{ height: 24, fontSize: 11 }} onClick={() => onScrub(null)}>
          Jump to Live
        </button>
      )}
    </footer>
  );
};
