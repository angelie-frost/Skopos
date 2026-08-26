import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, stat, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

/**
 * Figma response cache.
 *
 * The problem this solves is not throughput, it is *quota*. Figma's limits are
 * per user, per plan, per endpoint tier — and getting file content or an image
 * is Tier 1, the most expensive kind. A personal access token pointed at a file
 * living in a Starter-plan workspace is capped at single digits per month,
 * regardless of the seat the token owner holds elsewhere. It is the *file's*
 * plan that governs, which is why "I'm on Pro and still blocked" is a common
 * and correct complaint.
 *
 * Against that, an uncached scanner is unusable by design: re-scanning the same
 * frame after a developer pushes a fix spends the same quota as the first scan,
 * even though the design has not moved. In practice a designer runs the same
 * frame five to fifteen times during one fix cycle.
 *
 * Three mechanisms, in order of how much quota they save:
 *
 *  1. **Content cache.** Keyed on file + node + the file's `version` string, so
 *     entries invalidate exactly when the design changes and never otherwise.
 *     A version probe is one cheap request; the node payload it guards is the
 *     expensive one.
 *  2. **In-flight coalescing.** Two scans launched seconds apart share a single
 *     upstream request rather than racing each other into the bucket.
 *  3. **Circuit breaker.** Figma answers 429 with a `Retry-After` that is
 *     routinely measured in *days*, not seconds. Once seen, every subsequent
 *     call fails locally and instantly with the real reset time, instead of
 *     spending another request to be told the same thing.
 *
 * The store is the OS temp directory: it survives dev-server restarts, needs no
 * schema, and is safe to delete. Swap `readEntry`/`writeEntry` for Redis if this
 * ever runs multi-instance.
 */

const CACHE_DIR = join(tmpdir(), "skopos-figma-cache");
const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000;

export interface CacheStats {
  hit: boolean;
  /** Which layer answered: memory, disk, or the network. */
  source: "memory" | "disk" | "network";
  ageMs?: number;
  /** Figma calls this scan actually spent. */
  requestsSpent: number;
}

interface Entry<T> {
  value: T;
  storedAt: number;
  version?: string;
}

const memory = new Map<string, Entry<unknown>>();
const inFlight = new Map<string, Promise<unknown>>();

/**
 * Cooldowns are keyed by token *and* file, not held as one global.
 *
 * The original was a single module-level `cooldownUntil`, which produced a
 * genuinely misleading failure: a 429 on one token silently blocked every
 * other token in the same process. A user who created a second Figma account
 * to get a fresh token saw "this token is still inside a rate-limit cooldown"
 * on the very first scan — before any request had left the machine. The tool
 * reported a Figma refusal that Figma never made.
 *
 * Keyed by file as well because Figma's Tier-1 limits are scoped to the
 * resource: being throttled on one file says nothing about another.
 *
 * The token is hashed, never stored in full — this map is process memory, but
 * a credential should not sit in it in plaintext regardless.
 */
interface Cooldown {
  until: number;
  reason: string;
  /** True when Figma reported the low tier — a plan problem, not pacing. */
  planLimited: boolean;
}

const cooldowns = new Map<string, Cooldown>();

function cooldownKey(token: string, fileKey: string): string {
  return `${createHash("sha1").update(token).digest("hex").slice(0, 12)}:${fileKey}`;
}

export class RateLimitCooldown extends Error {
  constructor(
    readonly resetsAt: number,
    readonly detail: string,
    /** Plan-tier limit — waiting will not help, and nor will another token. */
    readonly planLimited = false,
  ) {
    super(detail);
    this.name = "RateLimitCooldown";
  }
}

export function noteRateLimit(
  token: string,
  fileKey: string,
  retryAfterSeconds: number | null,
  limitType?: string | null,
): void {
  // Cap the local cooldown at an hour even when Figma says four days. The
  // header is authoritative for Figma, but a UI that refuses to try for four
  // days is indistinguishable from a broken tool — one retry an hour later is
  // cheap and occasionally succeeds when the bucket is shared.
  const planLimited = limitType === "low";

  // A plan-tier limit is not a pacing problem and waiting does not clear it —
  // the file is capped per month. Backing off for an hour and retrying just
  // spends another request to be told the same thing, so those get a longer
  // local hold and a message that points at the actual fix.
  const cap = planLimited ? 6 * 3600 : 3600;
  const seconds = Math.min(retryAfterSeconds ?? 60, cap);

  cooldowns.set(cooldownKey(token, fileKey), {
    until: Date.now() + seconds * 1000,
    planLimited,
    reason: planLimited
      ? "Figma reports its lowest rate-limit tier for this file, which means the file lives in a Starter/Free workspace. The file's own plan governs the limit — not the plan on the account whose token you're using, so a different token will hit the same wall."
      : "Figma is rate-limiting this token on this file.",
  });
}

export function checkCooldown(token: string, fileKey: string): void {
  const entry = cooldowns.get(cooldownKey(token, fileKey));
  if (!entry) return;

  if (Date.now() >= entry.until) {
    // Expired. Drop it rather than leaving a stale entry to be re-read.
    cooldowns.delete(cooldownKey(token, fileKey));
    return;
  }

  throw new RateLimitCooldown(entry.until, entry.reason, entry.planLimited);
}

export function cooldownRemainingMs(token: string, fileKey: string): number {
  const entry = cooldowns.get(cooldownKey(token, fileKey));
  return entry ? Math.max(0, entry.until - Date.now()) : 0;
}

/** Wired to the UI's "Clear cooldown" escape hatch. */
export function clearCooldown(token?: string, fileKey?: string): void {
  if (token && fileKey) cooldowns.delete(cooldownKey(token, fileKey));
  else cooldowns.clear();
}

function keyOf(parts: string[]): string {
  return createHash("sha1").update(parts.join("|")).digest("hex").slice(0, 20);
}

async function readEntry<T>(key: string): Promise<Entry<T> | null> {
  const hot = memory.get(key);
  if (hot) return hot as Entry<T>;

  try {
    const raw = await readFile(join(CACHE_DIR, `${key}.json`), "utf8");
    const entry = JSON.parse(raw) as Entry<T>;
    memory.set(key, entry);
    return entry;
  } catch {
    return null;
  }
}

async function writeEntry<T>(key: string, entry: Entry<T>): Promise<void> {
  memory.set(key, entry);
  try {
    await mkdir(CACHE_DIR, { recursive: true });
    await writeFile(join(CACHE_DIR, `${key}.json`), JSON.stringify(entry), "utf8");
  } catch {
    // Disk cache is an optimisation. A read-only filesystem degrades to
    // memory-only, which still coalesces within a single process.
  }
}

export interface CachedOptions<T> {
  /** Stable identity for the thing being fetched. */
  parts: string[];
  /** Cooldowns are per token + file, so both are needed to check one. */
  token?: string;
  fileKey?: string;
  /**
   * The file's `version` string. When supplied, a changed version invalidates
   * regardless of age — which is what lets the TTL be generous without ever
   * serving a stale design.
   */
  version?: string;
  ttlMs?: number;
  /** Skip the cache and refetch. Wired to the UI's "force refresh". */
  force?: boolean;
  fetcher: () => Promise<T>;
}

export async function cached<T>(options: CachedOptions<T>): Promise<{ value: T; stats: CacheStats }> {
  const key = keyOf(options.parts);
  const ttl = options.ttlMs ?? DEFAULT_TTL_MS;

  if (!options.force) {
    const entry = await readEntry<T>(key);
    if (entry) {
      const age = Date.now() - entry.storedAt;
      const versionMatches = options.version === undefined || entry.version === options.version;
      if (versionMatches && age < ttl) {
        return {
          value: entry.value,
          stats: { hit: true, source: memory.has(key) ? "memory" : "disk", ageMs: age, requestsSpent: 0 },
        };
      }
    }

    // Someone else is already fetching this exact thing — wait for their result
    // rather than opening a second request against the same bucket.
    const pending = inFlight.get(key);
    if (pending) {
      const value = (await pending) as T;
      return { value, stats: { hit: true, source: "memory", ageMs: 0, requestsSpent: 0 } };
    }
  }

  // Deliberately after the cache lookup. The previous version checked the
  // cooldown first, which meant a throttled token could not read its own
  // cached copy of a frame it had already fetched — the exact situation the
  // cache exists to cover, and the opposite of what the error message claimed.
  if (options.token && options.fileKey) checkCooldown(options.token, options.fileKey);

  const promise = options.fetcher();
  inFlight.set(key, promise);

  try {
    const value = await promise;
    await writeEntry(key, { value, storedAt: Date.now(), version: options.version });
    return { value, stats: { hit: false, source: "network", requestsSpent: 1 } };
  } finally {
    inFlight.delete(key);
  }
}

/** Bytes on disk and entry count, for the UI's cache panel. */
export async function cacheSummary(): Promise<{ entries: number; bytes: number }> {
  try {
    const files = await readdir(CACHE_DIR);
    let bytes = 0;
    for (const file of files) {
      const info = await stat(join(CACHE_DIR, file)).catch(() => null);
      if (info) bytes += info.size;
    }
    return { entries: files.length, bytes };
  } catch {
    return { entries: 0, bytes: 0 };
  }
}

export async function clearCache(): Promise<void> {
  memory.clear();
  try {
    const files = await readdir(CACHE_DIR);
    await Promise.all(files.map((file) => unlink(join(CACHE_DIR, file)).catch(() => {})));
  } catch {
    /* nothing cached yet */
  }
}
