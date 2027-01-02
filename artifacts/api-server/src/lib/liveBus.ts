import { EventEmitter } from "events";

export type LiveEventSeverity = "info" | "success" | "warning" | "critical";

export interface LiveShopEvent {
  id: number;
  timestamp: string;
  type: string;
  severity: LiveEventSeverity;
  title: string;
  description: string;
  amountLyd?: number;
  newUsdRate?: number;
  actor: string;
  sourceDevice: "pc" | "mobile" | "system";
  entityType?: string;
  entityId?: number;
  /** Sent instead of an event the phone's user may not read: refresh, show nothing. */
  quiet?: boolean;
}

class LiveEventBus extends EventEmitter {
  private seq = 1;
  private recent: LiveShopEvent[] = [];
  private readonly maxRecent = 50;

  publish(input: Omit<LiveShopEvent, "id" | "timestamp">): LiveShopEvent {
    const evt: LiveShopEvent = {
      id: this.seq++,
      timestamp: new Date().toISOString(),
      ...input,
    };
    this.recent.unshift(evt);
    if (this.recent.length > this.maxRecent) {
      this.recent.length = this.maxRecent;
    }
    this.emit("event", evt);
    return evt;
  }

  /** A user, a password or a phone changed: every open phone stream checks at once whether it may go on. */
  accountsChanged(): void {
    this.emit("accounts");
  }

  /** The newest events first, each as `read` lets the user see it (null leaves it out). */
  getRecent(limit: number, read: (evt: LiveShopEvent) => LiveShopEvent | null): LiveShopEvent[] {
    const out: LiveShopEvent[] = [];
    for (const evt of this.recent) {
      const seen = read(evt);
      if (seen && out.push(seen) >= limit) break;
    }
    return out;
  }
}

export const liveBus = new LiveEventBus();
liveBus.setMaxListeners(100);

export function emitLiveEvent(input: Omit<LiveShopEvent, "id" | "timestamp">): LiveShopEvent {
  return liveBus.publish(input);
}
