import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

export default function SupportAuditPage() {
  return (
    <div style={{ padding: "2rem", fontFamily: "system-ui" }}>
      <h1>Support Audit History</h1>
      <p style={{ color: "#666" }}>
        Authorized support audit events. Secrets and tokens are redacted.
      </p>
      <div style={{ marginTop: "1rem" }}>
        <a href="/support" style={{ color: "#0066cc" }}>
          ← Back to Support Portal
        </a>
      </div>
    </div>
  );
}