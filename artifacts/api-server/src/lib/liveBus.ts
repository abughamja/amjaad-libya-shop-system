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
  ownerOnly?: boolean;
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

  getRecent(limit = 30, includeOwnerOnly = true): LiveShopEvent[] {
    const filtered = includeOwnerOnly
      ? this.recent
      : this.recent.filter((e) => !e.ownerOnly);
    return filtered.slice(0, limit);
  }
}

export const liveBus = new LiveEventBus();
liveBus.setMaxListeners(100);

export function emitLiveEvent(input: Omit<LiveShopEvent, "id" | "timestamp">): LiveShopEvent {
  return liveBus.publish(input);
}
