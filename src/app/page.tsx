import { redirect } from "next/navigation";

import { getCurrentPrincipal } from "@/auth/principal";

export const dynamic = "force-dynamic";

/** Entry point: send authenticated users to the workspace, everyone else to sign in. */
export default async function Home() {
  const principal = await getCurrentPrincipal();
  redirect(principal ? "/dashboard" : "/login");
}
