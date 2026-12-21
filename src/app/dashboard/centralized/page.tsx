import { redirect } from "next/navigation";

/** Replaced by the per-store figures in reports. */
export default function Page(): never {
  redirect("/dashboard/reports");
}
