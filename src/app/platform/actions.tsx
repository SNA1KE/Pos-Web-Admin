"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

const LABELS: Record<string, { label: string; confirm?: string; tone: string }> = {
  active: { label: "Approve", tone: "bg-[#ef5b45] text-white" },
  rejected: {
    label: "Decline",
    confirm: "Decline this request? The company will not be able to sign in.",
    tone: "bg-[#f4f7f9] text-[#0b2a3c]",
  },
  suspended: {
    label: "Pause",
    confirm: "Pause this company? Its dashboard and tills stop working until you resume it.",
    tone: "bg-[#f4f7f9] text-[#0b2a3c]",
  },
  resume: { label: "Resume", tone: "bg-[#0b2a3c] text-white" },
};

/** Status buttons for one company. `actions` lists target statuses; "resume" sends active. */
export function StatusActions({ tenantId, actions }: { tenantId: string; actions: string[] }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send(action: string) {
    const meta = LABELS[action];
    if (meta.confirm && !window.confirm(meta.confirm)) return;
    setPending(true);
    setError(null);
    try {
      const response = await fetch(`/api/platform/tenants/${tenantId}/status`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: action === "resume" ? "active" : action }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { error?: string };
        setError(body.error ?? "The change could not be saved.");
        return;
      }
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex gap-2">
        {actions.map((action) => (
          <button
            key={action}
            className={`rounded-full px-4 py-1.5 text-sm font-bold disabled:opacity-50 ${LABELS[action].tone}`}
            disabled={pending}
            onClick={() => send(action)}
            type="button"
          >
            {LABELS[action].label}
          </button>
        ))}
      </div>
      {error ? <p className="text-xs text-red-700">{error}</p> : null}
    </div>
  );
}

export function PlatformSignOut() {
  const router = useRouter();
  return (
    <button
      className="rounded-full bg-white px-4 py-1.5 text-sm font-semibold text-[#0b2a3c]"
      onClick={async () => {
        await fetch("/api/platform/logout", { method: "POST" }).catch(() => undefined);
        router.replace("/platform/login");
        router.refresh();
      }}
      type="button"
    >
      Sign out
    </button>
  );
}
