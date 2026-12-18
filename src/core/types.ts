export type NodeId = string;

export type NodeRole = 'follower' | 'pre-candidate' | 'candidate' | 'leader';

export type NodeStatus = 'alive' | 'crashed' | 'paused';

export type CommandOp =
  | { type: 'SET'; key: string; value: string }
  | { type: 'DEL'; key: string }
  | { type: 'CAS'; key: string; expected: string; value: string }
  | { type: 'NOOP' };

export interface LogEntry {
  index: number; // 1-based log index
  term: number;
  command: CommandOp;
  commandId: string;
}

export interface CommandResult {
  commandId: string;
  applied: boolean;
  value?: string | null;
  message: string;
}

export interface ClientRequest {
  id: string;
  command: CommandOp;
  status: 'pending' | 'committed' | 'applied' | 'redirected' | 'failed';
  submittedTick: number;
  committedTick?: number;
  appliedTick?: number;
  leaderId?: NodeId;
  logIndex?: number;
  logTerm?: number;
  result?: CommandResult;
}

export interface RequestVoteArgs {
  kind: 'RequestVote';
  term: number;
  candidateId: NodeId;
  lastLogIndex: number;
  lastLogTerm: number;
  preVote?: boolean;
}

export interface RequestVoteReply {
  kind: 'RequestVoteReply';
  term: number;
  voteGranted: boolean;
  preVote?: boolean;
}

export interface AppendEntriesArgs {
  kind: 'AppendEntries';
  term: number;
  leaderId: NodeId;
  prevLogIndex: number;
  prevLogTerm: number;
  entries: LogEntry[];
  leaderCommit: number;
}

export interface AppendEntriesReply {
  kind: 'AppendEntriesReply';
  term: number;
  success: boolean;
  matchIndex: number;
  conflictIndex?: number;
  conflictTerm?: number;
}

export type RpcPayload =
  | RequestVoteArgs
  | RequestVoteReply
  | AppendEntriesArgs
  | AppendEntriesReply;

export interface InFlightMessage {
  id: string;
  from: NodeId;
  to: NodeId;
  payload: RpcPayload;
  sentTick: number;
  deliverTick: number;
  dropped: boolean;
  duplicated?: boolean;
}

export interface RaftConfig {
  electionTimeoutMin: number;
  electionTimeoutMax: number;
  heartbeatInterval: number;
  preVoteEnabled: boolean;
}

export interface NetworkConfig {
  minLatency: number;
  maxLatency: number;
  dropRate: number; // 0..1
  duplicateRate: number; // 0..1
  reorderRate: number; // 0..1
}

export interface NodePersistentState {
  currentTerm: number;
  votedFor: NodeId | null;
  log: LogEntry[];
}

export interface NodeVolatileState {
  commitIndex: number;
  lastApplied: number;
  role: NodeRole;
  status: NodeStatus;
  leaderId: NodeId | null;
  votesReceived: NodeId[];
  preVotesReceived: NodeId[];
  electionTimer: number;
  electionTimeout: number;
  heartbeatTimer: number;
  // Leader-only replication tracking
  nextIndex: Record<NodeId, number>;
  matchIndex: Record<NodeId, number>;
}

export interface NodeSnapshot {
  id: NodeId;
  persistent: NodePersistentState;
  volatile: NodeVolatileState;
  kvState: Record<string, string>;
  appliedHistory: Array<{ index: number; term: number; commandId: string }>;
}

export type EventCategory = 'RPC' | 'ELECTION' | 'COMMIT' | 'FAULT' | 'CLIENT' | 'INVARIANT';

export interface SimEvent {
  id: number;
  tick: number;
  category: EventCategory;
  summary: string;
  nodeId?: NodeId;
  from?: NodeId;
  to?: NodeId;
  term?: number;
  detail?: Record<string, unknown>;
}

export type InvariantId =
  | 'ELECTION_SAFETY'
  | 'LEADER_APPEND_ONLY'
  | 'LOG_MATCHING'
  | 'LEADER_COMPLETENESS'
  | 'STATE_MACHINE_SAFETY';

export interface InvariantStatus {
  id: InvariantId;
  name: string;
  description: string;
  ok: boolean;
  checksPassed: number;
  violations: number;
  lastViolation?: string;
}

export interface ClusterSnapshot {
  tick: number;
  seed: number;
  nodeIds: NodeId[];
  nodes: Record<NodeId, NodeSnapshot>;
  inFlight: InFlightMessage[];
  /** Set of directional blocked links represented as `${from}->${to}` */
  blockedLinks: string[];
  networkConfig: NetworkConfig;
  raftConfig: RaftConfig;
  clientRequests: ClientRequest[];
  invariants: Record<InvariantId, InvariantStatus>;
  metrics: ClusterMetrics;
  lastEventId: number;
}

export interface ClusterMetrics {
  rpcsSent: number;
  rpcsDelivered: number;
  rpcsDropped: number;
  electionsStarted: number;
  leadersElected: number;
  entriesCommitted: number;
  entriesApplied: number;
  clientCommandsSubmitted: number;
  clientCommandsApplied: number;
  conflictsResolved: number;
}

export interface ScenarioAction {
  atTick: number;
  label: string;
  apply: (cluster: ClusterController) => void;
}

export interface ScenarioDefinition {
  id: string;
  name: string;
  subtitle: string;
  description: string;
  difficulty: 'Core' | 'Intermediate' | 'Chaos';
  nodeCount: number;
  seed: number;
  preVoteEnabled?: boolean;
  networkConfig?: Partial<NetworkConfig>;
  raftConfig?: Partial<RaftConfig>;
  actions: ScenarioAction[];
}

export interface ClusterController {
  getTick(): number;
  getNodeIds(): NodeId[];
  getLeaderId(): NodeId | null;
  submitCommand(command: CommandOp): ClientRequest;
  crashNode(nodeId: NodeId): void;
  restartNode(nodeId: NodeId): void;
  pauseNode(nodeId: NodeId): void;
  resumeNode(nodeId: NodeId): void;
  setLinkBlocked(from: NodeId, to: NodeId, blocked: boolean, symmetric?: boolean): void;
  healAllLinks(): void;
  applyPartition(groups: NodeId[][]): void;
  setNetworkConfig(partial: Partial<NetworkConfig>): void;
  setPreVote(enabled: boolean): void;
}
