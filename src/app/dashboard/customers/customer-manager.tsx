"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export interface CustomerRow {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  address: string | null;
  notes: string | null;
  status: string;
}

const FIELDS = [
  { name: "name", label: "Name", type: "text", required: true, max: 200 },
  { name: "email", label: "Email", type: "email", required: false, max: 320 },
  { name: "phone", label: "Phone", type: "tel", required: false, max: 20 },
  { name: "address", label: "Address", type: "text", required: false, max: 500 },
  { name: "notes", label: "Notes", type: "text", required: false, max: 500 },
] as const;

const LINK = "text-sm underline-offset-4 hover:underline disabled:opacity-60";

export function CustomerManager({
  customers,
  canManage,
}: {
  customers: CustomerRow[];
  canManage: boolean;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState<CustomerRow | null>(null);
  const [formKey, setFormKey] = useState(0);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send(url: string, method: string, body?: unknown): Promise<boolean> {
    setError(null);
    setPending(true);
    try {
      const response = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as { error?: string };
        setError(payload.error ?? "The customer could not be saved.");
        return false;
      }
      router.refresh();
      return true;
    } catch {
      setError("The server could not be reached.");
      return false;
    } finally {
      setPending(false);
    }
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = Object.fromEntries(new FormData(event.currentTarget));
    const saved = editing
      ? await send(`/api/customers/${editing.id}`, "PUT", body)
      : await send("/api/customers", "POST", body);
    if (saved) {
      setEditing(null);
      setFormKey((key) => key + 1);
    }
  }

  return (
    <>
      {error ? (
        <p className="text-sm text-red-700 dark:text-red-400" role="alert">
          {error}
        </p>
      ) : null}

      {customers.length === 0 ? (
        <p className="rounded-md border border-zinc-200 px-4 py-3 text-sm text-zinc-600 dark:border-zinc-800 dark:text-zinc-400">
          No customers found.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-zinc-200 dark:border-zinc-800">
          <table className="min-w-full divide-y divide-zinc-200 text-sm dark:divide-zinc-800">
            <thead className="bg-zinc-50 text-left text-xs font-medium uppercase tracking-wide text-zinc-500 dark:bg-zinc-900">
              <tr>
                <th className="px-4 py-3">Name</th>
                <th className="px-4 py-3">Email</th>
                <th className="px-4 py-3">Phone</th>
                <th className="px-4 py-3">Status</th>
                {canManage ? <th className="px-4 py-3">Actions</th> : null}
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
              {customers.map((customer) => (
                <tr key={customer.id}>
                  <td className="px-4 py-3 font-medium">{customer.name}</td>
                  <td className="px-4 py-3">{customer.email ?? "—"}</td>
                  <td className="px-4 py-3">{customer.phone ?? "—"}</td>
                  <td className="px-4 py-3 capitalize">{customer.status}</td>
                  {canManage ? (
                    <td className="flex gap-4 px-4 py-3">
                      <button
                        className={LINK}
                        disabled={pending}
                        onClick={() => setEditing(customer)}
                        type="button"
                      >
                        Edit
                      </button>
                      <button
                        className={LINK}
                        disabled={pending}
                        onClick={() =>
                          void send(
                            `/api/customers/${customer.id}`,
                            customer.status === "active" ? "DELETE" : "POST",
                          )
                        }
                        type="button"
                      >
                        {customer.status === "active" ? "Archive" : "Restore"}
                      </button>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {canManage ? (
        <form
          className="flex flex-col gap-3 rounded-lg border border-zinc-200 p-5 dark:border-zinc-800"
          key={`${editing?.id ?? "new"}-${formKey}`}
          onSubmit={submit}
        >
          <h2 className="text-lg font-medium">
            {editing ? `Edit ${editing.name}` : "Add customer"}
          </h2>
          <div className="grid gap-3 sm:grid-cols-2">
            {FIELDS.map((field) => (
              <label className="flex flex-col gap-1 text-sm" key={field.name}>
                {field.label}
                <input
                  className="rounded-md border border-zinc-300 bg-white px-3 py-2 dark:border-zinc-700 dark:bg-zinc-950"
                  defaultValue={editing?.[field.name] ?? ""}
                  maxLength={field.max}
                  name={field.name}
                  required={field.required}
                  type={field.type}
                />
              </label>
            ))}
          </div>
          <div className="flex gap-4">
            <button
              className="w-fit rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-800 disabled:opacity-60 dark:bg-zinc-100 dark:text-zinc-900"
              disabled={pending}
              type="submit"
            >
              {pending ? "Saving…" : "Save customer"}
            </button>
            {editing ? (
              <button className={LINK} onClick={() => setEditing(null)} type="button">
                Cancel
              </button>
            ) : null}
          </div>
        </form>
      ) : null}
    </>
  );
}
