"use client";

import { useEffect } from "react";

const KEY = "pos_login_renewed_at";
/** The access token lasts 15 minutes; renew comfortably before that. */
const RENEW_AFTER_MS = 10 * 60 * 1000;

async function renew(olderThanMs: number): Promise<boolean> {
  if (Date.now() - Number(localStorage.getItem(KEY) ?? 0) < olderThanMs) return true;
  try {
    const response = await fetch("/api/auth/refresh", { method: "POST" });
    if (response.ok) localStorage.setItem(KEY, String(Date.now()));
    else if (response.status === 401) localStorage.removeItem(KEY);
    return response.ok;
  } catch {
    return false; // Offline: the next tick tries again.
  }
}

/**
 * Renews the login cookies. Tabs share one refresh token and the server treats a replayed
 * one as theft, so only one tab renews at a time and the others see its result.
 */
export async function renewLogin(olderThanMs = RENEW_AFTER_MS): Promise<boolean> {
  return navigator.locks
    ? await navigator.locks.request(KEY, () => renew(olderThanMs))
    : renew(olderThanMs);
}

/** True when this browser was signed in and did not sign out. */
export const wasSignedIn = () => localStorage.getItem(KEY) !== null;
export const forgetLogin = () => localStorage.removeItem(KEY);

/** Keeps the dashboard signed in while it is open. */
export function KeepSignedIn() {
  useEffect(() => {
    const tick = () => void renewLogin();
    tick();
    const timer = setInterval(tick, 60_000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, []);
  return null;
}
