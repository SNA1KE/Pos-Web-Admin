"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

export function SupportBanner() {
  const router = useRouter();
  const [session, setSession] = useState<{
    targetTenant: string;
    expiresAt: string;
    remaining: number;
  } | null>(null);

  useEffect(() => {
    const check = async () => {
      try {
        const res = await fetch("/api/support/sessions?check=true");
        if (res.ok) {
          const data = await res.json();
          if (data.session) {
            setSession(data.session);
          } else {
            setSession(null);
          }
        } else {
          setSession(null);
        }
      } catch {
        setSession(null);
      }
    };

    check();
    const interval = setInterval(check, 30000);
    return () => clearInterval(interval);
  }, []);

  if (!session) return null;

  const minutes = Math.floor(session.remaining / 60);
  const seconds = session.remaining % 60;

  return (
    <div
      style={{
        position: "fixed",
        top: 0,
        left: 0,
        right: 0,
        background: "#dc2626",
        color: "white",
        padding: "0.75rem 1rem",
        zIndex: 9999,
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        fontWeight: "bold",
      }}
    >
      <span>
        ⚠️ SUPPORT MODE — Target: {session.targetTenant} — Read-only — Expires in{" "}
        {minutes}:{seconds.toString().padStart(2, "0")}
      </span>
      <button
        onClick={async () => {
          await fetch("/api/support/auth/logout", { method: "POST" });
          router.replace("/support");
          router.refresh();
        }}
        style={{
          background: "white",
          color: "#dc2626",
          border: "none",
          padding: "0.5rem 1rem",
          cursor: "pointer",
          fontWeight: "bold",
        }}
      >
        Exit Support
      </button>
    </div>
  );
}