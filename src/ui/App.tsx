import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Layers, Terminal, ScrollText, Flame } from 'lucide-react';
import {
  RaftCluster,
  SCENARIOS,
  getScenarioById,
  type ClusterSnapshot,
  type CommandOp,
  type NetworkConfig,
  type NodeId,
} from '../core/index.ts';
import { TopBar } from './components/TopBar.tsx';
import { TopologyCanvas } from './components/TopologyCanvas.tsx';
import { NodeInspector } from './components/NodeInspector.tsx';
import { LogsPanel } from './components/LogsPanel.tsx';
import { ClientPanel } from './components/ClientPanel.tsx';
import { EventsPanel } from './components/EventsPanel.tsx';
import { ChaosPanel } from './components/ChaosPanel.tsx';
import { TimelineBar } from './components/TimelineBar.tsx';

type SideTab = 'logs' | 'client' | 'events' | 'chaos';

export const App: React.FC = () => {
  const [scenarioId, setScenarioId] = useState<string>(SCENARIOS[2].id); // Start on Split-Brain Partition for drama!
  const clusterRef = useRef<RaftCluster>(new RaftCluster({ scenario: SCENARIOS[2] }));
  const [liveSnapshot, setLiveSnapshot] = useState<ClusterSnapshot>(() => clusterRef.current.snapshot());
  const [scrubIndex, setScrubIndex] = useState<number | null>(null);
  const [isPlaying, setIsPlaying] = useState<boolean>(true);
  const [speed, setSpeed] = useState<number>(1.5);
  const [selectedNodeId, setSelectedNodeId] = useState<NodeId | null>(null);
  const [activeTab, setActiveTab] = useState<SideTab>('logs');

  const syncSnapshot = useCallback(() => {
    setLiveSnapshot(clusterRef.current.snapshot());
  }, []);

  const loadScenario = useCallback((id: string) => {
    const scenario = getScenarioById(id) ?? SCENARIOS[0];
    clusterRef.current = new RaftCluster({ scenario });
    setScenarioId(scenario.id);
    setScrubIndex(null);
    setSelectedNodeId(null);
    setLiveSnapshot(clusterRef.current.snapshot());
    setIsPlaying(true);
  }, []);

  // Main deterministic simulation loop
  useEffect(() => {
    if (!isPlaying || scrubIndex !== null) return;
    const intervalMs = Math.max(30, Math.round(130 / speed));
    const handle = window.setInterval(() => {
      clusterRef.current.step();
      syncSnapshot();
    }, intervalMs);
    return () => window.clearInterval(handle);
  }, [isPlaying, speed, scrubIndex, syncSnapshot]);

  const snapshots = clusterRef.current.getSnapshots();
  const displaySnapshot =
    scrubIndex !== null && snapshots[scrubIndex] ? snapshots[scrubIndex] : liveSnapshot;

  const events = clusterRef.current.getEvents();
  const allInvariantsOk = Object.values(displaySnapshot.invariants).every((i) => i.ok);
  const currentScenario = getScenarioById(scenarioId);

  const handleStep = () => {
    setScrubIndex(null);
    setIsPlaying(false);
    clusterRef.current.step();
    syncSnapshot();
  };

  const handleStepTen = () => {
    setScrubIndex(null);
    setIsPlaying(false);
    clusterRef.current.stepMany(10);
    syncSnapshot();
  };

  const handleTogglePlay = () => {
    if (scrubIndex !== null) {
      setScrubIndex(null);
      setIsPlaying(true);
      return;
    }
    setIsPlaying((p) => !p);
  };

  const handleToggleLink = (a: NodeId, b: NodeId) => {
    const blocked = new Set(clusterRef.current.snapshot().blockedLinks);
    const shouldBlock = !(blocked.has(`${a}->${b}`) && blocked.has(`${b}->${a}`));
    clusterRef.current.setLinkBlocked(a, b, shouldBlock, true);
    syncSnapshot();
  };

  const handleToggleDirectedLink = (from: NodeId, to: NodeId) => {
    const blocked = new Set(clusterRef.current.snapshot().blockedLinks);
    clusterRef.current.setLinkBlocked(from, to, !blocked.has(`${from}->${to}`), false);
    syncSnapshot();
  };

  const handleUpdateNetwork = (partial: Partial<NetworkConfig>) => {
    clusterRef.current.setNetworkConfig(partial);
    syncSnapshot();
  };

  const handleIsolateLeader = () => {
    const leader = clusterRef.current.getLeaderId();
    if (!leader) return;
    const others = clusterRef.current.getNodeIds().filter((id) => id !== leader);
    clusterRef.current.applyPartition([[leader], others]);
    syncSnapshot();
  };

  const handleMajoritySplit = () => {
    const ids = clusterRef.current.getNodeIds();
    const leader = clusterRef.current.getLeaderId() ?? ids[0];
    const others = ids.filter((id) => id !== leader);
    clusterRef.current.applyPartition([[leader, others[0]], others.slice(1)]);
    syncSnapshot();
  };

  const handleExportTrace = () => {
    const json = clusterRef.current.exportTrace();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `quorum-${scenarioId}-t${liveSnapshot.tick}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSubmitCommand = (cmd: CommandOp) => {
    setScrubIndex(null);
    clusterRef.current.submitCommand(cmd);
    syncSnapshot();
  };

  const selectedNode = selectedNodeId ? displaySnapshot.nodes[selectedNodeId] : null;
  const highestTerm = Math.max(
    ...displaySnapshot.nodeIds.map((id) => displaySnapshot.nodes[id].persistent.currentTerm),
  );
  const activeLeader = displaySnapshot.nodeIds.find(
    (id) =>
      displaySnapshot.nodes[id].volatile.role === 'leader' &&
      displaySnapshot.nodes[id].volatile.status === 'alive',
  );

  return (
    <div className="app-shell">
      <TopBar
        isPlaying={isPlaying}
        speed={speed}
        scenarioId={scenarioId}
        preVoteEnabled={displaySnapshot.raftConfig.preVoteEnabled}
        allInvariantsOk={allInvariantsOk}
        tick={displaySnapshot.tick}
        isScrubbing={scrubIndex !== null}
        onTogglePlay={handleTogglePlay}
        onStep={handleStep}
        onStepTen={handleStepTen}
        onReset={() => loadScenario(scenarioId)}
        onSpeedChange={setSpeed}
        onScenarioChange={loadScenario}
        onTogglePreVote={() => {
          clusterRef.current.setPreVote(!clusterRef.current.snapshot().raftConfig.preVoteEnabled);
          syncSnapshot();
        }}
        onExportTrace={handleExportTrace}
      />

      <main className="workspace">
        {/* Left: Interactive Cluster Topology */}
        <section className="canvas-pane">
          <div className="canvas-header">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 12, fontWeight: 600 }}>Cluster Topology</span>
              <span className="pill pill-leader mono">
                Leader: {activeLeader ?? 'electing…'}
              </span>
              <span className="pill pill-candidate mono">Term {highestTerm}</span>
            </div>

            <div className="metrics-strip">
              <span className="metric-chip">
                RPCs <strong>{displaySnapshot.metrics.rpcsSent}</strong>
              </span>
              <span className="metric-chip">
                Dropped <strong>{displaySnapshot.metrics.rpcsDropped}</strong>
              </span>
              <span className="metric-chip">
                Commits <strong>{displaySnapshot.metrics.entriesCommitted}</strong>
              </span>
            </div>
          </div>

          <div className="topology-wrap">
            {currentScenario && (
              <div className="scenario-banner">
                <div className="scenario-banner-title">{currentScenario.name}</div>
                <div className="scenario-banner-desc">{currentScenario.subtitle}</div>
              </div>
            )}

            <TopologyCanvas
              snapshot={displaySnapshot}
              selectedNodeId={selectedNodeId}
              onSelectNode={setSelectedNodeId}
              onToggleLink={handleToggleLink}
            />

            <div className="legend-overlay">
              <span className="legend-item">
                <span className="legend-dot" style={{ background: '#f59e0b' }} />
                Leader / AppendEntries
              </span>
              <span className="legend-item">
                <span className="legend-dot" style={{ background: '#38bdf8' }} />
                Candidate / RequestVote
              </span>
              <span className="legend-item">
                <span className="legend-dot" style={{ background: '#34d399' }} />
                Follower / Ack
              </span>
              <span className="legend-item">
                <span className="legend-dot" style={{ background: '#ef4444' }} />
                Crashed / Blocked
              </span>
              <span style={{ color: 'var(--text-muted)' }}>· Click link to cut</span>
            </div>

            {selectedNode && (
              <NodeInspector
                node={selectedNode}
                onClose={() => setSelectedNodeId(null)}
                onCrash={() => {
                  clusterRef.current.crashNode(selectedNode.id);
                  syncSnapshot();
                }}
                onRestart={() => {
                  clusterRef.current.restartNode(selectedNode.id);
                  syncSnapshot();
                }}
                onPause={() => {
                  clusterRef.current.pauseNode(selectedNode.id);
                  syncSnapshot();
                }}
                onResume={() => {
                  clusterRef.current.resumeNode(selectedNode.id);
                  syncSnapshot();
                }}
              />
            )}
          </div>
        </section>

        {/* Right: Multi-tab Inspector */}
        <aside className="side-pane">
          <nav className="tab-bar">
            <button
              className={`tab-btn ${activeTab === 'logs' ? 'active' : ''}`}
              onClick={() => setActiveTab('logs')}
            >
              <Layers size={13} />
              Logs
            </button>
            <button
              className={`tab-btn ${activeTab === 'client' ? 'active' : ''}`}
              onClick={() => setActiveTab('client')}
            >
              <Terminal size={13} />
              Client KV
            </button>
            <button
              className={`tab-btn ${activeTab === 'events' ? 'active' : ''}`}
              onClick={() => setActiveTab('events')}
            >
              <ScrollText size={13} />
              Trace ({events.length})
            </button>
            <button
              className={`tab-btn ${activeTab === 'chaos' ? 'active' : ''}`}
              onClick={() => setActiveTab('chaos')}
            >
              <Flame size={13} />
              Chaos &amp; Safety
            </button>
          </nav>

          <div className="panel-body">
            {activeTab === 'logs' && (
              <LogsPanel
                snapshot={displaySnapshot}
                selectedNodeId={selectedNodeId}
                onSelectNode={(id) => setSelectedNodeId(id)}
              />
            )}
            {activeTab === 'client' && (
              <ClientPanel snapshot={displaySnapshot} onSubmitCommand={handleSubmitCommand} />
            )}
            {activeTab === 'events' && <EventsPanel events={events} />}
            {activeTab === 'chaos' && (
              <ChaosPanel
                snapshot={displaySnapshot}
                onUpdateNetwork={handleUpdateNetwork}
                onToggleDirectedLink={handleToggleDirectedLink}
                onHealAll={() => {
                  clusterRef.current.healAllLinks();
                  syncSnapshot();
                }}
                onIsolateLeader={handleIsolateLeader}
                onMajoritySplit={handleMajoritySplit}
              />
            )}
          </div>
        </aside>
      </main>

      <TimelineBar snapshots={snapshots} scrubIndex={scrubIndex} onScrub={setScrubIndex} />
    </div>
  );
};
