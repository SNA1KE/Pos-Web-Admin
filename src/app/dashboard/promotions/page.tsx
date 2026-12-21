import { redirect } from "next/navigation";

/** Not in the first release: checkout does not support promotions yet. */
export default function Page(): never {
  redirect("/dashboard");
}
