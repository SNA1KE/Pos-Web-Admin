"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { forgetLogin } from "../keep-signed-in";

export function LogoutButton() {
  const router = useRouter();
  const [pending, setPending] = useState(false);

  async function onClick() {
    setPending(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } finally {
      forgetLogin();
      router.replace("/login");
      router.refresh();
    }
  }

  return (
    <button
      className="rounded-md border border-zinc-300 px-3 py-1.5 text-sm font-medium disabled:opacity-60 dark:border-zinc-700"
      type="button"
      onClick={onClick}
      disabled={pending}
    >
      {pending ? "Signing out..." : "Sign out"}
    </button>
  );
}
