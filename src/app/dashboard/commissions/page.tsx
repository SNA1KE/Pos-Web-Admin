import Link from "next/link";

export const dynamic = "force-dynamic";

export default function CommissionsPage() {
  return (
    <div style={{ padding: "2rem", fontFamily: "system-ui" }}>
      <h1>Commissions & Tips</h1>
      <p style={{ color: "#666" }}>
        Commission rules, records, and tip allocations. All amounts are in their original currency.
      </p>
      <div style={{ marginTop: "2rem", display: "flex", gap: "1rem" }}>
        <Link href="/dashboard" style={{ color: "#0066cc" }}>← Dashboard</Link>
      </div>
      <div style={{ marginTop: "2rem" }}>
        <h2>Commission Rules</h2>
        <p style={{ color: "#999" }}>Configure commission rules via POST /api/commissions/rules</p>
      </div>
      <div style={{ marginTop: "2rem" }}>
        <h2>Commission Records</h2>
        <p style={{ color: "#999" }}>View via GET /api/commissions/records?tenantId=...</p>
      </div>
      <div style={{ marginTop: "2rem" }}>
        <h2>Tip Records</h2>
        <p style={{ color: "#999" }}>View via GET /api/tips?tenantId=...</p>
      </div>
    </div>
  );
}