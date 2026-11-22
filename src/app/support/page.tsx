import Link from "next/link";
import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

export default function SupportPage() {
  return (
    <div style={{ padding: "2rem", fontFamily: "system-ui" }}>
      <h1>Internal Support Portal</h1>
      <p style={{ color: "#666" }}>
        This portal is for authorized internal support personnel only.
      </p>
      <div style={{ marginTop: "2rem" }}>
        <h2>Tenant Lookup</h2>
        <form action="/support/tenants" method="GET">
          <input
            type="text"
            name="q"
            placeholder="Search tenant by name..."
            style={{ padding: "0.5rem", width: "300px", marginRight: "0.5rem" }}
          />
          <button type="submit" style={{ padding: "0.5rem 1rem" }}>
            Search
          </button>
        </form>
      </div>
      <div style={{ marginTop: "2rem" }}>
        <Link href="/dashboard" style={{ color: "#0066cc" }}>
          ← Back to Merchant Dashboard
        </Link>
      </div>
    </div>
  );
}