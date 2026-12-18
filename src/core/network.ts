import type { InFlightMessage, NetworkConfig, NodeId, RpcPayload } from './types.ts';
import type { SeededRng } from './prng.ts';

export function linkKey(from: NodeId, to: NodeId): string {
  return `${from}->${to}`;
}

export class NetworkSimulator {
  private config: NetworkConfig;
  private rng: SeededRng;
  private inFlight: InFlightMessage[] = [];
  private blockedLinks: Set<string> = new Set();
  private msgCounter = 0;

  constructor(config: NetworkConfig, rng: SeededRng) {
    this.config = { ...config };
    this.rng = rng;
  }

  getConfig(): NetworkConfig {
    return { ...this.config };
  }

  setConfig(partial: Partial<NetworkConfig>): void {
    this.config = {
      ...this.config,
      ...partial,
    };
    if (this.config.minLatency < 1) this.config.minLatency = 1;
    if (this.config.maxLatency < this.config.minLatency) {
      this.config.maxLatency = this.config.minLatency;
    }
    this.config.dropRate = Math.max(0, Math.min(1, this.config.dropRate));
    this.config.duplicateRate = Math.max(0, Math.min(1, this.config.duplicateRate));
    this.config.reorderRate = Math.max(0, Math.min(1, this.config.reorderRate));
  }

  setLinkBlocked(from: NodeId, to: NodeId, blocked: boolean, symmetric = false): void {
    const k1 = linkKey(from, to);
    if (blocked) this.blockedLinks.add(k1);
    else this.blockedLinks.delete(k1);

    if (symmetric) {
      const k2 = linkKey(to, from);
      if (blocked) this.blockedLinks.add(k2);
      else this.blockedLinks.delete(k2);
    }
  }

  isLinkBlocked(from: NodeId, to: NodeId): boolean {
    return this.blockedLinks.has(linkKey(from, to));
  }

  getBlockedLinks(): string[] {
    return Array.from(this.blockedLinks).sort();
  }

  restoreBlockedLinks(links: string[]): void {
    this.blockedLinks = new Set(links);
  }

  healAll(): void {
    this.blockedLinks.clear();
  }

  applyPartition(allNodeIds: NodeId[], groups: NodeId[][]): void {
    this.blockedLinks.clear();
    const groupOf = new Map<NodeId, number>();
    groups.forEach((group, idx) => {
      for (const id of group) groupOf.set(id, idx);
    });
    for (const from of allNodeIds) {
      for (const to of allNodeIds) {
        if (from === to) continue;
        const gFrom = groupOf.get(from) ?? -1;
        const gTo = groupOf.get(to) ?? -2;
        if (gFrom !== gTo) {
          this.blockedLinks.add(linkKey(from, to));
        }
      }
    }
  }

  send(tick: number, from: NodeId, to: NodeId, payload: RpcPayload): InFlightMessage[] {
    const created: InFlightMessage[] = [];
    const blocked = this.isLinkBlocked(from, to);
    const randomDrop = !blocked && this.rng.chance(this.config.dropRate);
    const dropped = blocked || randomDrop;

    let latency = this.rng.int(this.config.minLatency, this.config.maxLatency);
    if (this.rng.chance(this.config.reorderRate)) {
      latency += this.rng.int(3, 10);
    }

    const msg: InFlightMessage = {
      id: `m${++this.msgCounter}`,
      from,
      to,
      payload,
      sentTick: tick,
      deliverTick: tick + latency,
      dropped,
    };
    this.inFlight.push(msg);
    created.push(msg);

    if (!dropped && this.rng.chance(this.config.duplicateRate)) {
      const dup: InFlightMessage = {
        id: `m${++this.msgCounter}`,
        from,
        to,
        payload,
        sentTick: tick,
        deliverTick: tick + latency + this.rng.int(1, 5),
        dropped: false,
        duplicated: true,
      };
      this.inFlight.push(dup);
      created.push(dup);
    }

    return created;
  }

  /**
   * Pops all messages ready for delivery at `tick`.
   * Dropped messages are removed and returned separately for UI/event reporting.
   */
  drainDue(tick: number): { delivered: InFlightMessage[]; dropped: InFlightMessage[] } {
    const delivered: InFlightMessage[] = [];
    const dropped: InFlightMessage[] = [];
    const remaining: InFlightMessage[] = [];

    for (const msg of this.inFlight) {
      if (msg.deliverTick <= tick) {
        if (msg.dropped || this.isLinkBlocked(msg.from, msg.to)) {
          dropped.push({ ...msg, dropped: true });
        } else {
          delivered.push(msg);
        }
      } else {
        remaining.push(msg);
      }
    }

    this.inFlight = remaining;
    return { delivered, dropped };
  }

  getInFlight(): InFlightMessage[] {
    return this.inFlight.map((m) => ({ ...m }));
  }

  restoreInFlight(messages: InFlightMessage[]): void {
    this.inFlight = messages.map((m) => ({ ...m }));
  }
}
