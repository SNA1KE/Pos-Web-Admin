import { redirect } from "next/navigation";

import { getCurrentPrincipal } from "@/auth/principal";
import { listInventoryStores } from "@/inventory/service";

import { PageShell } from "../page-shell";
import { StoreManager } from "./store-manager";

export const dynamic = "force-dynamic";

export default async function StoresPage() {
  const principal = await getCurrentPrincipal();
  if (!principal) redirect("/login");
  if (principal.role !== "owner" && principal.role !== "manager") redirect("/dashboard");

  return (
    <PageShell intro="Each store has its own stock, tills, currency and tax." title="Stores">
      <StoreManager
        canManage={principal.role === "owner"}
        stores={await listInventoryStores(principal.sessionId)}
      />
    </PageShell>
  );
}
