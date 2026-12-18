import React from 'react';
import {
  Play,
  Pause,
  StepForward,
  RotateCcw,
  ShieldCheck,
  ShieldAlert,
  Download,
  Zap,
} from 'lucide-react';
import { SCENARIOS } from '../../core/index.ts';

interface TopBarProps {
  isPlaying: boolean;
  speed: number;
  scenarioId: string;
  preVoteEnabled: boolean;
  allInvariantsOk: boolean;
  tick: number;
  isScrubbing: boolean;
  onTogglePlay: () => void;
  onStep: () => void;
  onStepTen: () => void;
  onReset: () => void;
  onSpeedChange: (speed: number) => void;
  onScenarioChange: (scenarioId: string) => void;
  onTogglePreVote: () => void;
  onExportTrace: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  isPlaying,
  speed,
  scenarioId,
  preVoteEnabled,
  allInvariantsOk,
  tick,
  isScrubbing,
  onTogglePlay,
  onStep,
  onStepTen,
  onReset,
  onSpeedChange,
  onScenarioChange,
  onTogglePreVote,
  onExportTrace,
}) => {
  return (
    <header className="topbar">
      <div className="brand">
        <div className="brand-mark">Q</div>
        <div>
          <div className="brand-title">Quorum</div>
          <div className="brand-sub">Raft Consensus &amp; Chaos Debugger</div>
        </div>
      </div>

      <div className="transport-group">
        <button
          className={`btn ${isPlaying && !isScrubbing ? 'btn-warn' : 'btn-primary'}`}
          onClick={onTogglePlay}
          title={isPlaying ? 'Pause simulation' : 'Play simulation'}
        >
          {isPlaying && !isScrubbing ? <Pause size={14} /> : <Play size={14} />}
          {isPlaying && !isScrubbing ? 'Pause' : 'Play'}
        </button>
        <button className="btn btn-icon" onClick={onStep} title="Step 1 tick">
          <StepForward size={14} />
        </button>
        <button className="btn" onClick={onStepTen} title="Step 10 ticks">
          +10
        </button>
        <button className="btn btn-icon" onClick={onReset} title="Reset scenario">
          <RotateCcw size={14} />
        </button>

        <div style={{ width: 1, height: 18, background: 'var(--border)', margin: '0 4px' }} />

        <label className="mono" style={{ fontSize: 11, color: 'var(--text-muted)', paddingRight: 2 }}>
          {speed.toFixed(1)}×
        </label>
        <input
          type="range"
          min={0.5}
          max={5}
          step={0.5}
          value={speed}
          onChange={(e) => onSpeedChange(parseFloat(e.target.value))}
          style={{ width: 72 }}
          title="Simulation speed"
        />

        <div style={{ width: 1, height: 18, background: 'var(--border)', margin: '0 4px' }} />
        <span className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)', minWidth: 58 }}>
          t={tick}
        </span>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <select
          className="select-input"
          value={scenarioId}
          onChange={(e) => onScenarioChange(e.target.value)}
          title="Select chaos scenario"
        >
          {SCENARIOS.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name} ({s.difficulty})
            </option>
          ))}
        </select>

        <button
          className={`btn ${preVoteEnabled ? 'btn-success' : 'btn-outline'}`}
          onClick={onTogglePreVote}
          title="Toggle Raft Pre-Vote extension (§9.6)"
        >
          <Zap size={13} />
          Pre-Vote {preVoteEnabled ? 'ON' : 'OFF'}
        </button>

        <span className={`pill ${allInvariantsOk ? 'pill-ok' : 'pill-fail'}`}>
          {allInvariantsOk ? <ShieldCheck size={13} /> : <ShieldAlert size={13} />}
          {allInvariantsOk ? '5/5 Invariants OK' : 'Violation Detected'}
        </span>

        <button className="btn btn-outline btn-icon" onClick={onExportTrace} title="Export trace JSON">
          <Download size={14} />
        </button>
      </div>
    </header>
  );
};
