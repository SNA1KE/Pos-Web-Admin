import { redirect } from "next/navigation";

import { getCurrentPrincipal } from "@/auth/principal";
import { SessionInvalidError } from "@/db/client";
import {
  EmployeeForbiddenError,
  isEmployeeManager,
  listAssignableStores,
  listEmployees,
} from "@/employees/service";

import { EmployeeManager } from "./employee-manager";

export const dynamic = "force-dynamic";

/**
 * Employee directory and PIN administration. Role and store scope are re-checked by
 * PostgreSQL for every action; this page only decides what is useful to show.
 */
export default async function EmployeesPage() {
  const principal = await getCurrentPrincipal();
  if (!principal) {
    redirect("/login");
  }

  if (!isEmployeeManager(principal.role)) {
    return (
      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-8 px-6 py-16">
        <header className="flex items-start justify-between gap-4">
          <div className="flex flex-col gap-1">
            <h1 className="text-2xl font-semibold tracking-tight">Employees</h1>
          </div>
        </header>
        <p className="rounded-md border border-zinc-200 px-4 py-3 text-sm text-zinc-600 dark:border-zinc-800 dark:text-zinc-400">
          Only an owner or manager can view and manage employees.
        </p>
      </main>
    );
  }

  let employees;
  let stores;
  try {
    [employees, stores] = await Promise.all([
      listEmployees(principal.sessionId),
      listAssignableStores(principal.sessionId),
    ]);
  } catch (error) {
    if (error instanceof SessionInvalidError) {
      redirect("/login");
    }
    if (error instanceof EmployeeForbiddenError) {
      redirect("/dashboard");
    }
    throw error;
  }

  return (
    <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-8 px-6 py-16">
      <header className="flex items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight">Employees</h1>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Create terminal PINs, assign store access and revoke employees. PINs are stored
            only as salted Argon2id hashes.
          </p>
        </div>
      </header>

      <EmployeeManager
        canManageManagers={principal.role === "owner"}
        currentUserId={principal.userId}
        employees={employees}
        stores={stores}
      />
    </main>
  );
}
