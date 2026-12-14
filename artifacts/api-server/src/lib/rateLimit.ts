interface AttemptBucket {
  failures: number;
  lockedUntilMs: number;
  windowStartMs: number;
}

const buckets = new Map<string, AttemptBucket>();
const WINDOW_MS = 5 * 60 * 1000;
const LOCK_MS = 5 * 60 * 1000;
const MAX_FAILURES = 8;

export function checkLoginRateLimit(key: string): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const entry = buckets.get(key);
  if (!entry) return { allowed: true, retryAfterSec: 0 };

  if (entry.lockedUntilMs > now) {
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((entry.lockedUntilMs - now) / 1000)),
    };
  }
  if (now - entry.windowStartMs > WINDOW_MS) {
    buckets.delete(key);
    return { allowed: true, retryAfterSec: 0 };
  }
  return { allowed: true, retryAfterSec: 0 };
}

export function recordFailedLogin(key: string): void {
  const now = Date.now();
  const existing = buckets.get(key);
  if (!existing || now - existing.windowStartMs > WINDOW_MS) {
    buckets.set(key, { failures: 1, lockedUntilMs: 0, windowStartMs: now });
    return;
  }
  existing.failures += 1;
  if (existing.failures >= MAX_FAILURES) {
    existing.lockedUntilMs = now + LOCK_MS;
  }
}

export function clearFailedLogins(key: string): void {
  buckets.delete(key);
}
