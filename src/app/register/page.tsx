"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

interface FieldErrors {
  email?: string;
  password?: string;
  tenantName?: string;
  storeName?: string;
}

/**
 * Merchant onboarding. The form supplies business details only: tenant id, user id
 * and role are created server-side and can never be chosen here.
 */
export default function RegisterPage() {
  const router = useRouter();
  const [values, setValues] = useState({
    tenantName: "",
    storeName: "",
    email: "",
    password: "",
  });
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<FieldErrors>({});
  const [pending, setPending] = useState(false);

  function update(key: keyof typeof values) {
    return (event: React.ChangeEvent<HTMLInputElement>) =>
      setValues((current) => ({ ...current, [key]: event.target.value }));
  }

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setFields({});
    setPending(true);

    try {
      const response = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(values),
      });

      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as {
          error?: string;
          fields?: FieldErrors;
        };
        setError(body.error ?? "Registration failed.");
        setFields(body.fields ?? {});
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

  const inputClass =
    "rounded-md border border-zinc-300 bg-transparent px-3 py-2 text-base font-normal outline-none focus:border-zinc-500 dark:border-zinc-700";

  return (
    <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-6 px-6 py-16">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">Create your merchant account</h1>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          This creates your business, your first store, and your owner account.
        </p>
      </div>

      <form className="flex flex-col gap-4" onSubmit={onSubmit} noValidate>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Business name
          <input
            className={inputClass}
            name="tenantName"
            required
            value={values.tenantName}
            onChange={update("tenantName")}
          />
          {fields.tenantName ? <span className="text-xs text-red-600">{fields.tenantName}</span> : null}
        </label>

        <label className="flex flex-col gap-1 text-sm font-medium">
          First store name
          <input
            className={inputClass}
            name="storeName"
            required
            value={values.storeName}
            onChange={update("storeName")}
          />
          {fields.storeName ? <span className="text-xs text-red-600">{fields.storeName}</span> : null}
        </label>

        <label className="flex flex-col gap-1 text-sm font-medium">
          Email
          <input
            className={inputClass}
            type="email"
            name="email"
            autoComplete="email"
            required
            value={values.email}
            onChange={update("email")}
          />
          {fields.email ? <span className="text-xs text-red-600">{fields.email}</span> : null}
        </label>

        <label className="flex flex-col gap-1 text-sm font-medium">
          Password
          <input
            className={inputClass}
            type="password"
            name="password"
            autoComplete="new-password"
            minLength={12}
            required
            value={values.password}
            onChange={update("password")}
          />
          <span className="text-xs font-normal text-zinc-500">
            At least 12 characters. A passphrase is fine.
          </span>
          {fields.password ? <span className="text-xs text-red-600">{fields.password}</span> : null}
        </label>

        {error ? (
          <p className="rounded-md border border-red-300 px-3 py-2 text-sm text-red-700 dark:border-red-800 dark:text-red-400" role="alert">
            {error}
          </p>
        ) : null}

        <button
          className="rounded-md bg-foreground px-4 py-2 text-background disabled:opacity-60"
          type="submit"
          disabled={pending}
        >
          {pending ? "Creating account..." : "Create account"}
        </button>
      </form>

      <p className="text-sm text-zinc-600 dark:text-zinc-400">
        Already have an account?{" "}
        <Link className="font-medium underline" href="/login">
          Sign in
        </Link>
      </p>
    </main>
  );
}
