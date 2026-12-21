"use client";

import Link from "next/link";
import { useState } from "react";

interface FieldErrors {
  email?: string;
  password?: string;
  tenantName?: string;
  storeName?: string;
  contactName?: string;
  contactPhone?: string;
  note?: string;
}

/**
 * Merchant sign-up request. The form supplies business details only: tenant id, user
 * id and role are created server-side and can never be chosen here. The account stays
 * 'pending' until a platform admin approves it.
 */
export default function RegisterPage() {
  const [values, setValues] = useState({
    contactName: "",
    contactPhone: "",
    tenantName: "",
    storeName: "",
    email: "",
    password: "",
    note: "",
  });
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<FieldErrors>({});
  const [pending, setPending] = useState(false);

  function update(key: keyof typeof values) {
    return (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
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
        setError(body.error ?? "Your request could not be sent.");
        setFields(body.fields ?? {});
        return;
      }

      setSent(true);
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setPending(false);
    }
  }

  const inputClass =
    "rounded-md border border-zinc-300 bg-transparent px-3 py-2 text-base font-normal outline-none focus:border-zinc-500 dark:border-zinc-700";

  if (sent) {
    return (
      <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-4 px-6 py-16">
        <h1 className="text-2xl font-semibold tracking-tight">Request sent</h1>
        <p className="text-sm text-zinc-600 dark:text-zinc-400" role="status">
          Thank you. We will review your request and contact you. Once it is approved you can
          sign in with the email and password you chose.
        </p>
        <Link className="text-sm font-medium underline" href="/login">
          Back to sign in
        </Link>
      </main>
    );
  }

  return (
    <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-6 px-6 py-16">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">Request a merchant account</h1>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          Tell us about your business. We review every request and let you know when your
          account is ready.
        </p>
      </div>

      <form className="flex flex-col gap-4" onSubmit={onSubmit} noValidate>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Your name
          <input
            className={inputClass}
            name="contactName"
            autoComplete="name"
            required
            value={values.contactName}
            onChange={update("contactName")}
          />
          {fields.contactName ? <span className="text-xs text-red-600">{fields.contactName}</span> : null}
        </label>

        <label className="flex flex-col gap-1 text-sm font-medium">
          Phone
          <input
            className={inputClass}
            type="tel"
            name="contactPhone"
            autoComplete="tel"
            required
            value={values.contactPhone}
            onChange={update("contactPhone")}
          />
          {fields.contactPhone ? <span className="text-xs text-red-600">{fields.contactPhone}</span> : null}
        </label>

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

        <label className="flex flex-col gap-1 text-sm font-medium">
          Anything we should know? (optional)
          <textarea
            className={inputClass}
            name="note"
            rows={3}
            maxLength={1000}
            value={values.note}
            onChange={update("note")}
          />
          {fields.note ? <span className="text-xs text-red-600">{fields.note}</span> : null}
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
          {pending ? "Sending..." : "Send request"}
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
