import type { CommandOp, CommandResult } from './types.ts';

/**
 * Deterministic replicated Key-Value state machine.
 * Supports SET, DEL, CAS (compare-and-swap), and NOOP (leader commit barrier).
 */
export class KVStateMachine {
  private store: Map<string, string> = new Map();

  apply(commandId: string, command: CommandOp): CommandResult {
    switch (command.type) {
      case 'SET': {
        this.store.set(command.key, command.value);
        return {
          commandId,
          applied: true,
          value: command.value,
          message: `SET ${command.key} = ${command.value}`,
        };
      }
      case 'DEL': {
        const existed = this.store.delete(command.key);
        return {
          commandId,
          applied: true,
          value: null,
          message: existed ? `DEL ${command.key} (removed)` : `DEL ${command.key} (not found)`,
        };
      }
      case 'CAS': {
        const current = this.store.get(command.key) ?? null;
        if (current === command.expected) {
          this.store.set(command.key, command.value);
          return {
            commandId,
            applied: true,
            value: command.value,
            message: `CAS ${command.key}: ${command.expected} → ${command.value} (swapped)`,
          };
        }
        return {
          commandId,
          applied: false,
          value: current,
          message: `CAS ${command.key} failed (expected ${command.expected}, got ${current ?? 'null'})`,
        };
      }
      case 'NOOP': {
        return {
          commandId,
          applied: true,
          message: 'NOOP barrier',
        };
      }
    }
  }

  snapshot(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [k, v] of this.store.entries()) {
      out[k] = v;
    }
    return out;
  }

  reset(): void {
    this.store.clear();
  }

  restore(data: Record<string, string>): void {
    this.store = new Map(Object.entries(data));
  }
}

export function formatCommand(cmd: CommandOp): string {
  switch (cmd.type) {
    case 'SET':
      return `SET ${cmd.key}=${cmd.value}`;
    case 'DEL':
      return `DEL ${cmd.key}`;
    case 'CAS':
      return `CAS ${cmd.key} ${cmd.expected}→${cmd.value}`;
    case 'NOOP':
      return 'NOOP';
  }
}
