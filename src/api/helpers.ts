import { randomUUID } from "node:crypto";

/**
 * Standardized API response helpers.
 */

export interface ApiErrorBody {
  error: string;
  code?: string;
  field?: string;
  correlationId?: string;
}

export function jsonError(
  message: string,
  status: number = 400,
  extra?: Record<string, unknown>,
  correlationId?: string
): Response {
  const body: ApiErrorBody = {
    error: message,
    ...(extra?.code ? { code: extra.code as string } : {}),
    ...(extra?.field ? { field: extra.field as string } : {}),
    ...(correlationId ? { correlationId } : {}),
  };
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...(correlationId ? { "X-Correlation-Id": correlationId } : {}),
    },
  });
}

export function jsonOk(data: unknown, correlationId?: string): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      ...(correlationId ? { "X-Correlation-Id": correlationId } : {}),
    },
  });
}

export function getCorrelationId(request: Request): string {
  return request.headers.get("x-correlation-id") || request.headers.get("x-request-id") || randomUUID();
}

/**
 * Simple in-memory rate limiter.
 * For production, replace with Redis-backed or edge-based rate limiting.
 */
const rateLimitStore = new Map<string, { count: number; resetAt: number }>();

export function checkRateLimit(
  key: string,
  maxRequests: number,
  windowMs: number
): { allowed: boolean; remaining: number; resetAt: number } {
  const now = Date.now();
  const entry = rateLimitStore.get(key);

  if (!entry || now > entry.resetAt) {
    rateLimitStore.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, remaining: maxRequests - 1, resetAt: now + windowMs };
  }

  if (entry.count >= maxRequests) {
    return { allowed: false, remaining: 0, resetAt: entry.resetAt };
  }

  entry.count++;
  return { allowed: true, remaining: maxRequests - entry.count, resetAt: entry.resetAt };
}

export function getClientIp(request: Request): string {
  return (
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip") ||
    "unknown"
  );
}