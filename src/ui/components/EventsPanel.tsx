import React, { useState } from 'react';
import type { EventCategory, SimEvent } from '../../core/index.ts';

interface EventsPanelProps {
  events: SimEvent[];
}

const CAT_COLORS: Record<EventCategory, { bg: string; fg: string }> = {
  ELECTION: { bg: 'rgba(56, 189, 248, 0.16)', fg: '#7dd3fc' },
  COMMIT: { bg: 'rgba(52, 211, 153, 0.16)', fg: '#6ee7b7' },
  CLIENT: { bg: 'rgba(245, 158, 11, 0.16)', fg: '#fcd34d' },
  FAULT: { bg: 'rgba(239, 68, 68, 0.18)', fg: '#fca5a5' },
  RPC: { bg: 'rgba(148, 163, 184, 0.14)', fg: '#cbd5e1' },
  INVARIANT: { bg: 'rgba(239, 68, 68, 0.3)', fg: '#fecaca' },
};

const CATEGORIES: Array<EventCategory | 'ALL'> = [
  'ALL',
  'ELECTION',
  'COMMIT',
  'CLIENT',
  'FAULT',
  'RPC',
];

export const EventsPanel: React.FC<EventsPanelProps> = ({ events }) => {
  const [filter, setFilter] = useState<EventCategory | 'ALL'>('ALL');
  const [query, setQuery] = useState('');

  const filtered = events
    .filter((e) => (filter === 'ALL' ? true : e.category === filter))
    .filter((e) =>
      query.trim() === '' ? true : e.summary.toLowerCase().includes(query.trim().toLowerCase()),
    )
    .slice()
    .reverse()
    .slice(0, 120);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, height: '100%' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
        {CATEGORIES.map((cat) => (
          <button
            key={cat}
            className={`btn ${filter === cat ? 'btn-primary' : 'btn-outline'}`}
            style={{ height: 24, fontSize: 10, padding: '0 8px' }}
            onClick={() => setFilter(cat)}
          >
            {cat}
          </button>
        ))}
      </div>

      <input
        className="text-input"
        placeholder="Filter events by node, term, or keyword..."
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />

      <div className="section-card" style={{ flex: 1, overflowY: 'auto', padding: 8 }}>
        {filtered.length === 0 ? (
          <div style={{ fontSize: 11, color: 'var(--text-muted)', padding: 8 }}>
            No matching events.
          </div>
        ) : (
          filtered.map((evt) => {
            const c = CAT_COLORS[evt.category];
            return (
              <div key={evt.id} className="event-row">
                <span className="mono" style={{ color: 'var(--text-muted)' }}>
                  t={evt.tick}
                </span>
                <span className="cat-tag" style={{ background: c.bg, color: c.fg }}>
                  {evt.category}
                </span>
                <span style={{ color: 'var(--text-primary)' }}>{evt.summary}</span>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
