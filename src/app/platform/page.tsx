import { redirect } from "next/navigation";

import { platformListTenants, type PlatformTenant } from "@/db/auth-store";
import { currentPlatformSession } from "@/platform/session";

import { PlatformSignOut, StatusActions } from "./actions";

export const dynamic = "force-dynamic";

const BADGE: Record<PlatformTenant["status"], string> = {
  pending: "bg-amber-100 text-amber-800",
  active: "bg-[#e3f6f0] text-[#0b5a4a]",
  suspended: "bg-red-100 text-red-800",
  rejected: "bg-zinc-200 text-zinc-700",
};
const STATUS_TEXT: Record<PlatformTenant["status"], string> = {
  pending: "Waiting",
  active: "Active",
  suspended: "Paused",
  rejected: "Declined",
};
const ACTIONS: Record<PlatformTenant["status"], string[]> = {
  pending: ["active", "rejected"],
  active: ["suspended"],
  suspended: ["resume"],
  rejected: ["resume"],
};

const dateFormat = new Intl.DateTimeFormat("en", { dateStyle: "medium" });

/** Master view: every company on the platform, waiting requests first. */
export default async function PlatformPage() {
  const session = await currentPlatformSession();
  if (!session) {
    redirect("/platform/login");
  }

  const companies = await platformListTenants(session.sessionId);
  const waiting = companies.filter((c) => c.status === "pending");
  const others = companies.filter((c) => c.status !== "pending");
  const count = (status: PlatformTenant["status"]) =>
    companies.filter((c) => c.status === status).length;

  return (
    <main className="min-h-screen bg-[#f4f7f9] text-[#0b2a3c]">
      <header className="bg-[#0b2a3c] px-6 py-6 text-white">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-widest text-[#ff9a88]">Platform</p>
            <h1 className="text-2xl font-extrabold">All companies</h1>
            <p className="text-sm text-[#9fb0bc]">Signed in as {session.email}</p>
          </div>
          <PlatformSignOut />
        </div>
      </header>

      <div className="mx-auto flex max-w-5xl flex-col gap-8 px-6 py-8">
        <section className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          {(
            [
              ["Waiting", count("pending")],
              ["Active", count("active")],
              ["Paused", count("suspended")],
              ["Total", companies.length],
            ] as const
          ).map(([label, value]) => (
            <div key={label} className="rounded-2xl bg-white p-5 shadow-sm">
              <p className="text-sm text-[#6b8191]">{label}</p>
              <p className="text-3xl font-extrabold">{value}</p>
            </div>
          ))}
        </section>

        <section className="flex flex-col gap-3">
          <h2 className="text-lg font-extrabold">Requests waiting for you ({waiting.length})</h2>
          {waiting.length === 0 ? (
            <p className="rounded-2xl bg-white p-5 text-sm text-[#6b8191]">No new requests.</p>
          ) : (
            waiting.map((company) => <CompanyRow key={company.tenantId} company={company} detailed />)
          )}
        </section>

        <section className="flex flex-col gap-3">
          <h2 className="text-lg font-extrabold">Companies ({others.length})</h2>
          {others.map((company) => (
            <CompanyRow key={company.tenantId} company={company} />
          ))}
        </section>
      </div>
    </main>
  );
}

function CompanyRow({ company, detailed = false }: { company: PlatformTenant; detailed?: boolean }) {
  return (
    <article className="flex flex-col gap-3 rounded-2xl bg-white p-5 shadow-sm sm:flex-row sm:items-start sm:justify-between">
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-2">
          <h3 className="text-base font-bold">{company.name}</h3>
          <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${BADGE[company.status]}`}>
            {STATUS_TEXT[company.status]}
          </span>
        </div>
        <p className="text-sm text-[#4a6273]">
          {[company.contactName, company.ownerEmail, company.contactPhone].filter(Boolean).join(" · ")}
        </p>
        <p className="text-xs text-[#6b8191]">
          Joined {dateFormat.format(company.createdAt)} · {company.deviceCount} till
          {company.deviceCount === 1 ? "" : "s"}
        </p>
        {detailed && company.signupNote ? (
          <p className="mt-1 rounded-xl bg-[#f4f7f9] px-3 py-2 text-sm text-[#2d4a5c]">
            “{company.signupNote}”
          </p>
        ) : null}
      </div>
      <StatusActions tenantId={company.tenantId} actions={ACTIONS[company.status]} />
    </article>
  );
}
