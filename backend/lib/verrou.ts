/** Five wrong tries close a door for fifteen minutes. In memory: a restart opens it again. */
export const MAX_ATTEMPTS = 5;
const LOCKOUT_MS = 15 * 60 * 1000;

interface LockEntry { attempts: number; lockedUntil: number | null }
const lockMap = new Map<string, LockEntry>();

// Purge expired entries every hour to avoid memory leaks
setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of lockMap) {
    if (entry.lockedUntil && entry.lockedUntil < now) lockMap.delete(key);
  }
}, 60 * 60 * 1000).unref();

export function isLocked(key: string): { locked: boolean; minutesLeft: number } {
  const entry = lockMap.get(key);
  if (!entry?.lockedUntil) return { locked: false, minutesLeft: 0 };
  const now = Date.now();
  if (entry.lockedUntil > now) {
    return { locked: true, minutesLeft: Math.ceil((entry.lockedUntil - now) / 60000) };
  }
  lockMap.delete(key); // lock expired — clear
  return { locked: false, minutesLeft: 0 };
}

export function recordFailure(key: string): number {
  const entry = lockMap.get(key) ?? { attempts: 0, lockedUntil: null };
  entry.attempts += 1;
  if (entry.attempts >= MAX_ATTEMPTS) {
    entry.lockedUntil = Date.now() + LOCKOUT_MS;
  }
  lockMap.set(key, entry);
  return entry.attempts;
}

export function resetLock(key: string) {
  lockMap.delete(key);
}

export function attemptsLeft(key: string): number {
  return Math.max(0, MAX_ATTEMPTS - (lockMap.get(key)?.attempts ?? 0));
}

export function lockedMessage(minutesLeft: number): string {
  return `Compte temporairement verrouillé. Réessayez dans ${minutesLeft} minute${minutesLeft > 1 ? "s" : ""}.`;
}
