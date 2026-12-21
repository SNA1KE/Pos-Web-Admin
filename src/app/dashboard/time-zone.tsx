"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Tells the server which time zone "today" means for this browser. */
export function TimeZone({ current }: { current: string }) {
  const router = useRouter();
  useEffect(() => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    // Only act when the cookie changes, so a zone the server rejects cannot loop.
    if (zone && zone !== current && !document.cookie.includes(`tz=${zone}`)) {
      document.cookie = `tz=${zone}; path=/; max-age=31536000; samesite=lax`;
      if (document.cookie.includes(`tz=${zone}`)) router.refresh();
    }
  }, [current, router]);
  return null;
}
