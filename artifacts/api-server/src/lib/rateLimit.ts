import type { Request } from "express";
import { requestSource } from "./requestSource.js";

interface AttemptBucket {
  attempts: number;
  lockedUntilMs: number;
  windowStartMs: number;
}

const buckets = new Map<string, AttemptBucket>();
const WINDOW_MS = 5 * 60 * 1000;
const LOCK_MS = 5 * 60 * 1000;
/** Wrong attempts in a row by one visitor: the shop's PC, one phone on the Wi-Fi, one address on the internet. */
const MAX_PER_VISITOR = 8;
/** Wrong passwords from the whole internet together, for someone who keeps changing address. */
const MAX_FROM_INTERNET = 40;

const isOver = (b: AttemptBucket, now: number) => (b.lockedUntilMs || b.windowStartMs + WINDOW_MS) <= now;
const lockedFor = (key: string, now: number) => Math.max(0, (buckets.get(key)?.lockedUntilMs ?? 0) - now);

function count(key: string, max: number, now: number): void {
  let b = buckets.get(key);
  if (!b || isOver(b, now)) {
    // Someone who keeps changing address must not fill the memory
    if (buckets.size > 2000) for (const [k, old] of buckets) if (isOver(old, now)) buckets.delete(k);
    b = { attempts: 0, lockedUntilMs: 0, windowStartMs: now };
    buckets.set(key, b);
  }
  b.attempts += 1;
  if (b.attempts >= max) b.lockedUntilMs = now + LOCK_MS;
}

/**
 * Call before checking a password or a pairing code. Every attempt counts as wrong until `succeeded()`,
 * so sending many at the same moment gains nothing. Strangers on the internet can only lock out each
 * other: never the shop's PC, its Wi-Fi, or a phone that is already connected.
 */
export function startSignIn(req: Request, kind: "login" | "pair", usesPassword: boolean):
  | { allowed: false; error: string }
  | { allowed: true; succeeded: () => void } {
  const now = Date.now();
  const { from, client } = requestSource(req);
  const own = `${kind}:${from}:${client}`;
  const shared = from === "internet" && usesPassword ? "internet-passwords" : null;

  const wait = Math.max(lockedFor(own, now), shared ? lockedFor(shared, now) : 0);
  if (wait > 0) {
    return { allowed: false, error: `تم تجاوز عدد المحاولات الخاطئة، يرجى الانتظار ${Math.ceil(wait / 60_000)} دقيقة` };
  }
  count(own, MAX_PER_VISITOR, now);
  if (shared) count(shared, MAX_FROM_INTERNET, now);
  return {
    allowed: true,
    succeeded() {
      buckets.delete(own);
      const all = shared ? buckets.get(shared) : undefined;
      if (all) {
        all.attempts -= 1;
        if (all.attempts < MAX_FROM_INTERNET) all.lockedUntilMs = 0;
      }
    },
  };
}
