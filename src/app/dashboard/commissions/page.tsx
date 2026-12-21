import { redirect } from "next/navigation";

/** Not in the first release: there is no working screen yet. */
export default function Page(): never {
  redirect("/dashboard");
}
