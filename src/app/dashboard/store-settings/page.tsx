import { redirect } from "next/navigation";

/** Replaced by checkout settings, the only settings checkout reads. */
export default function Page(): never {
  redirect("/dashboard/sales/settings");
}
