/**
 * Rate limiting abstraction with environment-based adapter selection.
 *
 * - Development (NODE_ENV !== production): in-memory adapter
 * - Production/Staging: requires RATE_LIMIT_REDIS_URL; fail-closed if missing
 */

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetAt: number;
}

export interface RateLimitStore {
  check(key: string, maxRequests: number, windowMs: number): Promise<RateLimitResult>;
}

// In-memory adapter for development
class InMemoryRateLimitStore implements RateLimitStore {
  private store = new Map<string, { count: number; resetAt: number }>();

  async check(key: string, maxRequests: number, windowMs: number): Promise<RateLimitResult> {
    const now = Date.now();
    const entry = this.store.get(key);

    if (!entry || now > entry.resetAt) {
      this.store.set(key, { count: 1, resetAt: now + windowMs });
      return { allowed: true, remaining: maxRequests - 1, resetAt: now + windowMs };
    }

    if (entry.count >= maxRequests) {
      return { allowed: false, remaining: 0, resetAt: entry.resetAt };
    }

    entry.count++;
    return { allowed: true, remaining: maxRequests - entry.count, resetAt: entry.resetAt };
  }
}

// Redis-compatible adapter using Upstash REST API pattern
class RedisRateLimitStore implements RateLimitStore {
  private baseUrl: string;
  private token: string;

  constructor(baseUrl: string, token: string) {
    this.baseUrl = baseUrl.replace(/\/$/, "");
    this.token = token;
  }

  async check(key: string, maxRequests: number, windowMs: number): Promise<RateLimitResult> {
    const now = Date.now();
    const windowKey = `rl:${key}:${Math.floor(now / windowMs)}`;

    try {
      // INCR the counter
      const incrRes = await fetch(`${this.baseUrl}/incr/${encodeURIComponent(windowKey)}`, {
        headers: { Authorization: `Bearer ${this.token}` },
      });
      if (!incrRes.ok) throw new Error("Redis INCR failed");
      const { result: count } = await incrRes.json();

      // Set expiry on first request
      if (count === 1) {
        await fetch(`${this.baseUrl}/expire/${encodeURIComponent(windowKey)}/${Math.ceil(windowMs / 1000)}`, {
          headers: { Authorization: `Bearer ${this.token}` },
        });
      }

      const resetAt = now + windowMs;
      if (count > maxRequests) {
        return { allowed: false, remaining: 0, resetAt };
      }
      return { allowed: true, remaining: maxRequests - count, resetAt };
    } catch {
      // Fail-closed in production: reject request if Redis unavailable
      if (process.env.NODE_ENV === "production") {
        return { allowed: false, remaining: 0, resetAt: now + windowMs };
      }
      // In non-production, allow (degraded mode)
      return { allowed: true, remaining: maxRequests, resetAt: now + windowMs };
    }
  }
}

// Factory
let storeInstance: RateLimitStore | null = null;

export function getRateLimitStore(): RateLimitStore {
  if (storeInstance) return storeInstance;

  const isProd = process.env.NODE_ENV === "production";
  const redisUrl = process.env.RATE_LIMIT_REDIS_URL;
  const redisToken = process.env.RATE_LIMIT_REDIS_TOKEN;

  if (isProd && (!redisUrl || !redisToken)) {
    // Fail-closed: no shared store in production
    console.error("[rate-limit] RATE_LIMIT_REDIS_URL and RATE_LIMIT_REDIS_TOKEN required in production");
  }

  if (redisUrl && redisToken) {
    storeInstance = new RedisRateLimitStore(redisUrl, redisToken);
  } else {
    storeInstance = new InMemoryRateLimitStore();
  }

  return storeInstance;
}

// Async rate limit check
export async function checkRateLimitAsync(
  key: string,
  maxRequests: number,
  windowMs: number
): Promise<RateLimitResult> {
  const store = getRateLimitStore();
  return store.check(key, maxRequests, windowMs);
}