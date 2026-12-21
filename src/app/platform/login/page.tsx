"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

/** Master login for the platform owner's team. Separate from merchant sign-in. */
export default function PlatformLoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setPending(true);
    try {
      const response = await fetch("/api/platform/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { error?: string };
        setError(body.error ?? "Sign in failed.");
        return;
      }
      router.replace("/platform");
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setPending(false);
    }
  }

  const inputClass =
    "rounded-xl border border-[#d7e1e7] bg-white px-3 py-2.5 text-base text-[#0b2a3c] outline-none focus:border-[#0b2a3c]";

  return (
    <main className="flex min-h-screen flex-1 items-center justify-center bg-[#f4f7f9] px-6">
      <form
        className="flex w-full max-w-sm flex-col gap-4 rounded-3xl bg-white p-8 shadow-sm"
        onSubmit={onSubmit}
      >
        <div>
          <p className="text-xs font-bold uppercase tracking-widest text-[#ef5b45]">Platform</p>
          <h1 className="text-2xl font-extrabold text-[#0b2a3c]">Master login</h1>
        </div>
        <label className="flex flex-col gap-1 text-sm font-medium text-[#2d4a5c]">
          Email
          <input
            className={inputClass}
            type="email"
            autoComplete="username"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            required
          />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium text-[#2d4a5c]">
          Password
          <input
            className={inputClass}
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            required
          />
        </label>
        {error ? (
          <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
            {error}
          </p>
        ) : null}
        <button
          className="rounded-xl bg-[#ef5b45] px-4 py-3 font-bold text-white disabled:opacity-60"
          type="submit"
          disabled={pending}
        >
          {pending ? "Signing in..." : "Sign in"}
        </button>
      </form>
    </main>
  );
}
