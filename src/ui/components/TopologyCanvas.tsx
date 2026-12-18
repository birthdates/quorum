import React from 'react';
import type { ClusterSnapshot, InFlightMessage, NodeId, NodeSnapshot } from '../../core/index.ts';

interface TopologyCanvasProps {
  snapshot: ClusterSnapshot;
  selectedNodeId: NodeId | null;
  onSelectNode: (id: NodeId | null) => void;
  onToggleLink: (a: NodeId, b: NodeId) => void;
}

const CX = 360;
const CY = 265;
const RADIUS = 175;
const NODE_R = 36;

function nodePosition(idx: number, total: number): { x: number; y: number } {
  const angle = -Math.PI / 2 + (idx * 2 * Math.PI) / total;
  return {
    x: CX + Math.cos(angle) * RADIUS,
    y: CY + Math.sin(angle) * RADIUS,
  };
}

function roleColor(node: NodeSnapshot): string {
  if (node.volatile.status === 'crashed') return '#ef4444';
  if (node.volatile.status === 'paused') return '#fb923c';
  switch (node.volatile.role) {
    case 'leader':
      return '#f59e0b';
    case 'candidate':
      return '#38bdf8';
    case 'pre-candidate':
      return '#a78bfa';
    default:
      return '#34d399';
  }
}

function packetStyle(msg: InFlightMessage): { color: string; r: number; label: string } {
  if (msg.dropped) return { color: '#ef4444', r: 4.5, label: '✕' };
  switch (msg.payload.kind) {
    case 'RequestVote':
      return { color: msg.payload.preVote ? '#a78bfa' : '#38bdf8', r: 5.5, label: msg.payload.preVote ? 'PV' : 'RV' };
    case 'RequestVoteReply':
      return { color: msg.payload.voteGranted ? '#6ee7b7' : '#94a3b8', r: 4.5, label: msg.payload.voteGranted ? '✓' : '·' };
    case 'AppendEntries':
      return msg.payload.entries.length > 0
        ? { color: '#f59e0b', r: 6.5, label: 'AE' }
        : { color: '#fbbf24', r: 3.5, label: '' };
    case 'AppendEntriesReply':
      return { color: msg.payload.success ? '#34d399' : '#fb7185', r: 4, label: '' };
  }
}

export const TopologyCanvas: React.FC<TopologyCanvasProps> = ({
  snapshot,
  selectedNodeId,
  onSelectNode,
  onToggleLink,
}) => {
  const { nodeIds, nodes, inFlight, blockedLinks, tick } = snapshot;
  const blockedSet = new Set(blockedLinks);

  const posMap = new Map<NodeId, { x: number; y: number }>();
  nodeIds.forEach((id, i) => posMap.set(id, nodePosition(i, nodeIds.length)));

  const edges: Array<{ a: NodeId; b: NodeId; abBlocked: boolean; baBlocked: boolean }> = [];
  for (let i = 0; i < nodeIds.length; i++) {
    for (let j = i + 1; j < nodeIds.length; j++) {
      const a = nodeIds[i];
      const b = nodeIds[j];
      edges.push({
        a,
        b,
        abBlocked: blockedSet.has(`${a}->${b}`),
        baBlocked: blockedSet.has(`${b}->${a}`),
      });
    }
  }

  return (
    <svg
      className="topology-svg"
      viewBox="0 0 720 530"
      onClick={(e) => {
        if ((e.target as Element).tagName === 'svg') onSelectNode(null);
      }}
    >
      <defs>
        <filter id="glow-leader" x="-60%" y="-60%" width="220%" height="220%">
          <feGaussianBlur stdDeviation="6" result="coloredBlur" />
          <feMerge>
            <feMergeNode in="coloredBlur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
        <filter id="glow-packet" x="-80%" y="-80%" width="260%" height="260%">
          <feGaussianBlur stdDeviation="2.5" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>

      {/* Network Links */}
      <g>
        {edges.map(({ a, b, abBlocked, baBlocked }) => {
          const p1 = posMap.get(a)!;
          const p2 = posMap.get(b)!;
          const fullyBlocked = abBlocked && baBlocked;
          const asymmetric = abBlocked !== baBlocked;
          const stroke = fullyBlocked ? '#ef4444' : asymmetric ? '#fb923c' : '#24344f';
          const dash = fullyBlocked ? '5 5' : asymmetric ? '8 4' : undefined;

          return (
            <g key={`${a}-${b}`} onClick={() => onToggleLink(a, b)}>
              {/* Invisible wide hit area */}
              <line
                x1={p1.x}
                y1={p1.y}
                x2={p2.x}
                y2={p2.y}
                stroke="transparent"
                strokeWidth={14}
                style={{ cursor: 'pointer' }}
              />
              <line
                className="link-line"
                x1={p1.x}
                y1={p1.y}
                x2={p2.x}
                y2={p2.y}
                stroke={stroke}
                strokeWidth={fullyBlocked || asymmetric ? 2 : 1.5}
                strokeDasharray={dash}
                opacity={fullyBlocked ? 0.65 : asymmetric ? 0.85 : 0.7}
              />
              {(fullyBlocked || asymmetric) && (
                <g transform={`translate(${(p1.x + p2.x) / 2}, ${(p1.y + p2.y) / 2})`}>
                  <circle r={8} fill="#0c1220" stroke={stroke} strokeWidth={1.2} />
                  <text
                    textAnchor="middle"
                    dominantBaseline="central"
                    fontSize={9}
                    fontWeight={700}
                    fill={stroke}
                  >
                    {fullyBlocked ? '✕' : '⇄'}
                  </text>
                </g>
              )}
            </g>
          );
        })}
      </g>

      {/* Animated In-Flight RPC Packets */}
      <g>
        {inFlight.map((msg) => {
          const fromPos = posMap.get(msg.from);
          const toPos = posMap.get(msg.to);
          if (!fromPos || !toPos) return null;
          const dur = Math.max(1, msg.deliverTick - msg.sentTick);
          const progress = Math.max(0, Math.min(1, (tick - msg.sentTick) / dur));
          // Slight perpendicular arc offset so bidirectional packets don't overlap
          const dx = toPos.x - fromPos.x;
          const dy = toPos.y - fromPos.y;
          const len = Math.hypot(dx, dy) || 1;
          const nx = -dy / len;
          const ny = dx / len;
          const arc = Math.sin(progress * Math.PI) * 14;
          const x = fromPos.x + dx * progress + nx * arc;
          const y = fromPos.y + dy * progress + ny * arc;
          const st = packetStyle(msg);

          return (
            <g key={msg.id} transform={`translate(${x}, ${y})`} style={{ pointerEvents: 'none' }}>
              <circle
                r={st.r}
                fill={st.color}
                opacity={msg.dropped ? 0.55 : 0.95}
                filter={!msg.dropped ? 'url(#glow-packet)' : undefined}
              />
              {st.label && (
                <text
                  y={-9}
                  textAnchor="middle"
                  fontSize={8.5}
                  fontWeight={700}
                  fontFamily="var(--font-mono)"
                  fill={st.color}
                >
                  {st.label}
                </text>
              )}
            </g>
          );
        })}
      </g>

      {/* Raft Nodes */}
      <g>
        {nodeIds.map((id) => {
          const node = nodes[id];
          const pos = posMap.get(id)!;
          const color = roleColor(node);
          const isLeader = node.volatile.role === 'leader' && node.volatile.status === 'alive';
          const isSelected = selectedNodeId === id;

          // Election timeout radial progress ring
          const ringR = NODE_R + 7;
          const circ = 2 * Math.PI * ringR;
          const timeoutRatio =
            node.volatile.role === 'leader' || node.volatile.status !== 'alive'
              ? 0
              : Math.min(1, node.volatile.electionTimer / Math.max(1, node.volatile.electionTimeout));
          const dashOffset = circ * (1 - timeoutRatio);

          return (
            <g
              key={id}
              transform={`translate(${pos.x}, ${pos.y})`}
              onClick={() => onSelectNode(isSelected ? null : id)}
              style={{ cursor: 'pointer' }}
            >
              {isLeader && (
                <circle
                  className="leader-aura"
                  r={NODE_R + 10}
                  fill="none"
                  stroke="#f59e0b"
                  strokeWidth={2}
                />
              )}

              {isSelected && (
                <circle
                  r={NODE_R + 14}
                  fill="none"
                  stroke="#818cf8"
                  strokeWidth={1.8}
                  strokeDasharray="4 3"
                />
              )}

              {/* Background ring */}
              <circle
                r={ringR}
                fill="none"
                stroke="#18243a"
                strokeWidth={3}
              />

              {/* Election timeout progress arc */}
              {timeoutRatio > 0 && (
                <circle
                  r={ringR}
                  fill="none"
                  stroke={color}
                  strokeWidth={3}
                  strokeDasharray={circ}
                  strokeDashoffset={dashOffset}
                  strokeLinecap="round"
                  transform="rotate(-90)"
                  opacity={0.85}
                />
              )}

              {/* Main node disc */}
              <circle
                r={NODE_R}
                fill="#0e1628"
                stroke={color}
                strokeWidth={isLeader ? 3 : 2}
                filter={isLeader ? 'url(#glow-leader)' : undefined}
              />

              {/* Node ID */}
              <text
                y={-8}
                textAnchor="middle"
                fontSize={14}
                fontWeight={700}
                fill="#eef2f9"
                fontFamily="var(--font-mono)"
              >
                {id}
              </text>

              {/* Role label */}
              <text
                y={7}
                textAnchor="middle"
                fontSize={8.5}
                fontWeight={700}
                fill={color}
                letterSpacing="0.06em"
              >
                {node.volatile.status === 'crashed'
                  ? 'CRASHED'
                  : node.volatile.status === 'paused'
                    ? 'PAUSED'
                    : node.volatile.role.toUpperCase()}
              </text>

              {/* Term & commit badge */}
              <text
                y={20}
                textAnchor="middle"
                fontSize={9}
                fill="#94a3b8"
                fontFamily="var(--font-mono)"
              >
                T{node.persistent.currentTerm} · c{node.volatile.commitIndex}
              </text>

              {/* Vote count pill for active candidates */}
              {node.volatile.role === 'candidate' && node.volatile.status === 'alive' && (
                <g transform={`translate(${NODE_R - 4}, ${-NODE_R + 4})`}>
                  <rect x={-14} y={-9} width={28} height={16} rx={8} fill="#0284c7" />
                  <text
                    textAnchor="middle"
                    dominantBaseline="central"
                    fontSize={9}
                    fontWeight={700}
                    fill="#fff"
                    fontFamily="var(--font-mono)"
                  >
                    {node.volatile.votesReceived.length}/{Math.floor(nodeIds.length / 2) + 1}
                  </text>
                </g>
              )}
            </g>
          );
        })}
      </g>
    </svg>
  );
};
