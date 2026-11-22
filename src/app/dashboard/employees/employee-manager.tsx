"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import type { EmployeeDto, EmployeeRole, EmployeeStoreDto } from "@/employees/service";

type Draft = {
  email: string;
  displayName: string;
  role: EmployeeRole;
  pin: string;
  storeIds: string[];
};

function emptyDraft(defaultStoreId: string): Draft {
  return {
    email: "",
    displayName: "",
    role: "cashier",
    pin: "",
    storeIds: defaultStoreId ? [defaultStoreId] : [],
  };
}

function draftFrom(employee: EmployeeDto): Draft {
  return {
    email: employee.email,
    displayName: employee.displayName ?? "",
    role: employee.role,
    pin: "",
    storeIds: employee.storeIds,
  };
}

export function EmployeeManager({
  employees,
  stores,
  canManageManagers,
  currentUserId,
}: {
  employees: EmployeeDto[];
  stores: EmployeeStoreDto[];
  canManageManagers: boolean;
  currentUserId: string;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<"create" | "edit">("create");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(() => emptyDraft(stores[0]?.id ?? ""));
  const [resetFor, setResetFor] = useState<string | null>(null);
  const [resetPin, setResetPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const roles: EmployeeRole[] = canManageManagers
    ? ["cashier", "manager", "owner"]
    : ["cashier"];

  function toggleStore(storeId: string) {
    setDraft((current) => ({
      ...current,
      storeIds: current.storeIds.includes(storeId)
        ? current.storeIds.filter((id) => id !== storeId)
        : [...current.storeIds, storeId],
    }));
  }

  function startCreate() {
    setMode("create");
    setEditingId(null);
    setDraft(emptyDraft(stores[0]?.id ?? ""));
    setResetFor(null);
    setError(null);
    setNotice(null);
  }

  function startEdit(employee: EmployeeDto) {
    setMode("edit");
    setEditingId(employee.id);
    setDraft(draftFrom(employee));
    setResetFor(null);
    setError(null);
    setNotice(null);
  }

  function validate(): string | null {
    if (mode === "create" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(draft.email.trim())) {
      return "Enter a valid email address.";
    }
    if (draft.displayName.trim().length === 0 || draft.displayName.trim().length > 100) {
      return "Name must be 1-100 characters.";
    }
    if (draft.storeIds.length === 0) {
      return "Assign at least one store.";
    }
    if (mode === "create" && !/^\d{4,8}$/.test(draft.pin)) {
      return "PIN must be 4-8 digits.";
    }
    return null;
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    const invalid = validate();
    if (invalid) {
      setError(invalid);
      return;
    }

    setPending(true);
    try {
      const body =
        mode === "create"
          ? {
              email: draft.email.trim(),
              displayName: draft.displayName.trim(),
              role: draft.role,
              pin: draft.pin,
              storeIds: draft.storeIds,
            }
          : {
              displayName: draft.displayName.trim(),
              role: draft.role,
              storeIds: draft.storeIds,
            };
      const response = await fetch(
        mode === "create" ? "/api/employees" : `/api/employees/${editingId}`,
        {
          method: mode === "create" ? "POST" : "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
      );
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(payload.error ?? "The employee could not be saved.");
        return;
      }
      const saved = mode === "create" ? "Employee created." : "Employee updated.";
      startCreate();
      setNotice(saved);
      router.refresh();
    } catch {
      setError("The server could not be reached.");
    } finally {
      setPending(false);
    }
  }

  async function resetPinFor(employeeId: string) {
    setError(null);
    setNotice(null);
    if (!/^\d{4,8}$/.test(resetPin)) {
      setError("PIN must be 4-8 digits.");
      return;
    }
    setBusyId(employeeId);
    try {
      const response = await fetch(`/api/employees/${employeeId}/pin`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin: resetPin }),
      });
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(payload.error ?? "The PIN could not be reset.");
        return;
      }
      setResetFor(null);
      setResetPin("");
      setNotice("PIN reset. Active terminal sessions were signed out.");
      router.refresh();
    } catch {
      setError("The server could not be reached.");
    } finally {
      setBusyId(null);
    }
  }

  async function deactivate(employeeId: string) {
    if (!window.confirm("Deactivate this employee? Their sessions will be revoked.")) {
      return;
    }
    setError(null);
    setNotice(null);
    setBusyId(employeeId);
    try {
      const response = await fetch(`/api/employees/${employeeId}/deactivate`, {
        method: "POST",
      });
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(payload.error ?? "The employee could not be deactivated.");
        return;
      }
      if (editingId === employeeId) startCreate();
      setNotice("Employee deactivated.");
      router.refresh();
    } catch {
      setError("The server could not be reached.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="flex flex-col gap-8">
      <form
        className="flex flex-col gap-4 rounded-lg border border-zinc-200 p-5 dark:border-zinc-800"
        onSubmit={submit}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-medium">
            {mode === "create" ? "Add an employee" : "Edit employee"}
          </h2>
          {mode === "edit" ? (
            <button
              className="text-sm text-zinc-500 underline underline-offset-4 hover:text-zinc-900 dark:hover:text-zinc-100"
              onClick={startCreate}
              type="button"
            >
              Cancel edit
            </button>
          ) : null}
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-zinc-600 dark:text-zinc-400">Email</span>
            <input
              className="rounded-md border border-zinc-300 bg-transparent px-3 py-2 disabled:opacity-60 dark:border-zinc-700"
              disabled={mode === "edit"}
              maxLength={254}
              onChange={(event) => setDraft({ ...draft, email: event.target.value })}
              required
              type="email"
              value={draft.email}
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-zinc-600 dark:text-zinc-400">Display name</span>
            <input
              className="rounded-md border border-zinc-300 bg-transparent px-3 py-2 dark:border-zinc-700"
              maxLength={100}
              onChange={(event) => setDraft({ ...draft, displayName: event.target.value })}
              required
              value={draft.displayName}
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-zinc-600 dark:text-zinc-400">Role</span>
            <select
              className="rounded-md border border-zinc-300 bg-transparent px-3 py-2 dark:border-zinc-700"
              onChange={(event) =>
                setDraft({ ...draft, role: event.target.value as EmployeeRole })
              }
              value={draft.role}
            >
              {roles.map((role) => (
                <option key={role} value={role}>
                  {role}
                </option>
              ))}
            </select>
          </label>
          {mode === "create" ? (
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-zinc-600 dark:text-zinc-400">Terminal PIN</span>
              <input
                autoComplete="new-password"
                className="rounded-md border border-zinc-300 bg-transparent px-3 py-2 font-mono dark:border-zinc-700"
                inputMode="numeric"
                maxLength={8}
                onChange={(event) =>
                  setDraft({ ...draft, pin: event.target.value.replace(/\D/g, "") })
                }
                pattern="\d{4,8}"
                required
                type="password"
                value={draft.pin}
              />
            </label>
          ) : null}
        </div>

        <fieldset className="flex flex-col gap-2 text-sm">
          <legend className="text-zinc-600 dark:text-zinc-400">Store access</legend>
          <div className="flex flex-wrap gap-4">
            {stores.map((store) => (
              <label className="flex items-center gap-2" key={store.id}>
                <input
                  checked={draft.storeIds.includes(store.id)}
                  className="h-4 w-4"
                  onChange={() => toggleStore(store.id)}
                  type="checkbox"
                />
                <span>{store.name}</span>
              </label>
            ))}
          </div>
        </fieldset>

        {error ? (
          <p className="text-sm text-red-600 dark:text-red-400" role="alert">
            {error}
          </p>
        ) : null}
        {notice ? (
          <p className="text-sm text-emerald-700 dark:text-emerald-400" role="status">
            {notice}
          </p>
        ) : null}

        <button
          className="w-fit rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-700 disabled:opacity-60 dark:bg-white dark:text-black dark:hover:bg-zinc-200"
          disabled={pending || stores.length === 0}
          type="submit"
        >
          {pending ? "Saving…" : mode === "create" ? "Create employee" : "Save changes"}
        </button>
        {stores.length === 0 ? (
          <p className="text-xs text-zinc-500">
            No store is available for this role. An owner must create a store first.
          </p>
        ) : null}
      </form>

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-medium">Employees</h2>
        {employees.length === 0 ? (
          <p className="rounded-lg border border-dashed border-zinc-300 px-6 py-10 text-center text-sm text-zinc-600 dark:border-zinc-700 dark:text-zinc-400">
            No employees yet.
          </p>
        ) : (
          <ul className="divide-y divide-zinc-200 rounded-lg border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
            {employees.map((employee) => {
              const isSelf = employee.id === currentUserId;
              return (
                <li className="flex flex-col gap-3 p-4" key={employee.id}>
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex flex-col gap-1">
                      <span className="text-sm font-medium">
                        {employee.displayName ?? employee.email}
                        {isSelf ? " (you)" : ""}
                      </span>
                      <span className="text-xs text-zinc-500">{employee.email}</span>
                      <span className="font-mono text-xs text-zinc-500">
                        {employee.role} · {employee.storeIds.length} store
                        {employee.storeIds.length === 1 ? "" : "s"} ·{" "}
                        {employee.pinConfigured ? "PIN set" : "no PIN"}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-3">
                      <span
                        className={`rounded-full border px-2 py-0.5 text-xs ${
                          employee.active
                            ? "border-emerald-300 text-emerald-700 dark:border-emerald-800 dark:text-emerald-400"
                            : "border-zinc-300 text-zinc-500 dark:border-zinc-700"
                        }`}
                      >
                        {employee.active ? "Active" : "Inactive"}
                      </span>
                      {employee.active ? (
                        <>
                          <button
                            className="text-sm text-zinc-500 underline underline-offset-4 hover:text-zinc-900 dark:hover:text-zinc-100"
                            onClick={() => startEdit(employee)}
                            type="button"
                          >
                            Edit
                          </button>
                          <button
                            className="text-sm text-zinc-500 underline underline-offset-4 hover:text-zinc-900 dark:hover:text-zinc-100"
                            onClick={() => {
                              setResetFor(resetFor === employee.id ? null : employee.id);
                              setResetPin("");
                              setError(null);
                            }}
                            type="button"
                          >
                            Reset PIN
                          </button>
                          {!isSelf ? (
                            <button
                              className="text-sm text-zinc-500 underline underline-offset-4 hover:text-red-600 disabled:opacity-60 dark:hover:text-red-400"
                              disabled={busyId === employee.id}
                              onClick={() => deactivate(employee.id)}
                              type="button"
                            >
                              Deactivate
                            </button>
                          ) : null}
                        </>
                      ) : null}
                    </div>
                  </div>

                  {resetFor === employee.id ? (
                    <div className="flex flex-wrap items-end gap-3 rounded-md border border-zinc-200 p-3 dark:border-zinc-800">
                      <label className="flex flex-col gap-1 text-xs text-zinc-600 dark:text-zinc-400">
                        New PIN
                        <input
                          autoComplete="new-password"
                          className="rounded-md border border-zinc-300 bg-transparent px-3 py-2 font-mono text-sm dark:border-zinc-700"
                          inputMode="numeric"
                          maxLength={8}
                          onChange={(event) => setResetPin(event.target.value.replace(/\D/g, ""))}
                          type="password"
                          value={resetPin}
                        />
                      </label>
                      <button
                        className="rounded-md border border-zinc-300 px-3 py-2 text-sm font-medium hover:bg-zinc-50 disabled:opacity-60 dark:border-zinc-700 dark:hover:bg-zinc-900"
                        disabled={busyId === employee.id}
                        onClick={() => resetPinFor(employee.id)}
                        type="button"
                      >
                        {busyId === employee.id ? "Resetting…" : "Set PIN"}
                      </button>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
