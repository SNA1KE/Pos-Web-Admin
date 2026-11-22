-- RLS migration for customers table
-- References: DECISIONS.md § GDPR: data anonymization, not hard delete of customers
-- Ensures tenant isolation via RLS, consistent with stores/tenants pattern

-- Enable RLS on customers table
ALTER TABLE customers ENABLE ROW LEVEL SECURITY;

-- Create RLS policy: users can SELECT their own tenant's customers
-- This is applied via pos.current_tenant_id() GUC from Tier 2 security
ALTER TABLE customers FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation_customers ON customers
    FOR ALL
    USING (pos.current_tenant_id() = tenant_id)
    WITH CHECK (pos.current_tenant_id() = tenant_id);

GRANT SELECT, INSERT, UPDATE ON customers TO pos_app;

-- Index for common customer searches
CREATE INDEX idx_customers_tenant_active ON customers (tenant_id, status, deleted_at NULLS FIRST);