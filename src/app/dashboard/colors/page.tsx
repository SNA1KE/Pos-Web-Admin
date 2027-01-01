import { redirect } from "next/navigation";

import { getCurrentPrincipal } from "@/auth/principal";
import { getCompanyColors } from "@/company/service";

import { PageShell } from "../page-shell";
import { ColorPicker } from "./color-picker";

export const dynamic = "force-dynamic";

export default async function ColorsPage() {
  const principal = await getCurrentPrincipal();
  if (!principal) redirect("/login");
  if (principal.role !== "owner") redirect("/dashboard");
  const colors = await getCompanyColors(principal.sessionId);

  return (
    <PageShell intro="Choose how the dashboard looks for everyone in your company." title="Colours">
      <ColorPicker key={Object.values(colors).join()} saved={colors} />
    </PageShell>
  );
}
