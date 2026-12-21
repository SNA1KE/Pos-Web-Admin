import { redirect } from "next/navigation";

import { getCurrentPrincipal } from "@/auth/principal";
import { listInventoryStores } from "@/inventory/service";
import { listTransfers } from "@/inventory/transfers";

import { PageShell } from "../page-shell";
import { TransferManager } from "./transfer-manager";

export const dynamic = "force-dynamic";

export default async function TransfersPage() {
  const principal = await getCurrentPrincipal();
  if (!principal) redirect("/login");
  if (principal.role !== "owner" && principal.role !== "manager") redirect("/dashboard");

  const stores = await listInventoryStores(principal.sessionId);
  const transfers = await listTransfers(principal.sessionId);
  return (
    <PageShell
      intro="Stock leaves the first store when you send it, and is added to the second when someone receives it."
      title="Stock transfers"
    >
      <TransferManager stores={stores} transfers={transfers} />
    </PageShell>
  );
}
