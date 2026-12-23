"use client";

import Link from "next/link";

import { AuthFrame } from "../auth-frame";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { renewLogin, wasSignedIn } from "../keep-signed-in";

/**
 * Minimal login screen. Credentials go to the server route, which sets httpOnly
 * cookies. The browser never sees or stores a token.
 */
export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  // Back after the laptop slept: the 30-day session is usually still good.
  useEffect(() => {
    if (wasSignedIn()) void renewLogin(0).then((ok) => ok && router.replace("/dashboard"));
  }, [router]);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setPending(true);

    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });

      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { error?: string };
        setError(body.error ?? "Sign in failed.");
        return;
      }

      router.replace("/dashboard");
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <AuthFrame>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold tracking-tight">Sign in</h1>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          Use your merchant owner account.
        </p>
      </div>

      <form className="flex flex-col gap-4" onSubmit={onSubmit} noValidate>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Email
          <input
            className="rounded-xl border border-zinc-300 bg-white px-3 py-2.5 text-base font-normal outline-none focus:border-zinc-500 dark:border-zinc-700"
            type="email"
            name="email"
            autoComplete="email"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </label>

        <label className="flex flex-col gap-1 text-sm font-medium">
          Password
          <input
            className="rounded-xl border border-zinc-300 bg-white px-3 py-2.5 text-base font-normal outline-none focus:border-zinc-500 dark:border-zinc-700"
            type="password"
            name="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </label>

        {error ? (
          <p className="rounded-md border border-red-300 px-3 py-2 text-sm text-red-700 dark:border-red-800 dark:text-red-400" role="alert">
            {error}
          </p>
        ) : null}

        <button
          className="rounded-xl bg-[#ef5b45] px-4 py-3 font-semibold text-white hover:bg-[#e04a34] disabled:opacity-60"
          type="submit"
          disabled={pending}
        >
          {pending ? "Signing in..." : "Sign in"}
        </button>
      </form>

      <p className="text-sm text-zinc-600 dark:text-zinc-400">
        New merchant?{" "}
        <Link className="font-medium text-[#ef5b45] hover:underline" href="/register">
          Create an account
        </Link>
      </p>
    </AuthFrame>
  );
}
