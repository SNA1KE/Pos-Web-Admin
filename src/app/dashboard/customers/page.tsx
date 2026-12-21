import Link from "next/link";
import { redirect } from "next/navigation";

import { getCurrentPrincipal } from "@/auth/principal";
import { canManageCustomers, listCustomers } from "@/customers/service";
import { SessionInvalidError, withSession } from "@/db/client";

import { LogoutButton } from "../logout-button";
import { CustomerManager } from "./customer-manager";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 50;

/** Customer directory. Tenant scope is enforced by RLS; changes need owner/manager. */
export default async function CustomersPage({
  searchParams,
}: {
  searchParams: Promise<{ search?: string | string[]; page?: string | string[] }>;
}) {
  const principal = await getCurrentPrincipal();
  if (!principal) {
    redirect("/login");
  }

  const params = await searchParams;
  const search = typeof params.search === "string" ? params.search : "";
  const requested = Number(params.page ?? 1);
  const page = Number.isInteger(requested) && requested > 0 ? Math.min(requested, 100_000) : 1;

  let result;
  try {
    result = await withSession(principal.sessionId, (db, ctx) =>
      listCustomers(db, ctx, { page, pageSize: PAGE_SIZE, search }),
    );
  } catch (error) {
    if (error instanceof SessionInvalidError) {
      redirect("/login");
    }
    throw error;
  }

  const pages = Math.max(1, Math.ceil(result.total / PAGE_SIZE));
  const pageLink = (target: number) => ({
    pathname: "/dashboard/customers",
    query: { ...(search ? { search } : {}), page: target },
  });

  return (
    <main className="mx-auto flex w-full max-w-7xl flex-1 flex-col gap-8 px-6 py-16">
      <header className="flex items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <p className="text-sm">
            <Link
              className="text-zinc-500 underline-offset-4 hover:underline"
              href="/dashboard"
            >
              ← Merchant workspace
            </Link>
          </p>
          <h1 className="text-2xl font-semibold tracking-tight">Customers</h1>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">{result.total} found</p>
        </div>
        <LogoutButton />
      </header>

      <form className="flex flex-wrap gap-2">
        <input
          aria-label="Search by name, email or phone"
          className="w-72 rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
          defaultValue={search}
          name="search"
          placeholder="Name, email or phone"
          type="search"
        />
        <button
          className="rounded-md border border-zinc-300 px-4 py-2 text-sm font-medium dark:border-zinc-700"
          type="submit"
        >
          Search
        </button>
      </form>

      <CustomerManager
        canManage={canManageCustomers(principal.role)}
        customers={result.customers.map(
          ({ id, name, email, phone, address, notes, status }) => ({
            id,
            name,
            email,
            phone,
            address,
            notes,
            status,
          }),
        )}
      />

      {pages > 1 ? (
        <nav aria-label="Pages" className="flex gap-4 text-sm">
          {page > 1 ? <Link href={pageLink(page - 1)}>Previous</Link> : null}
          <span>
            Page {page} of {pages}
          </span>
          {page < pages ? <Link href={pageLink(page + 1)}>Next</Link> : null}
        </nav>
      ) : null}
    </main>
  );
}
