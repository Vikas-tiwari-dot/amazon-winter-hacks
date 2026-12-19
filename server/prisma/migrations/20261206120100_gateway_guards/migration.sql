-- SARATHI 2.0 P0 database guards.
-- 1) AuditLog is append-only, enforced immediately (the application never updates or deletes audit rows).
-- 2) Ledger/stock tables may only be written inside the Safe Write Gateway, which sets sarathi.gw=1 for its transaction.
--    SHADOW MODE by default (RAISE WARNING). Enforce after a clean soak:
--      UPDATE "SystemFlag" SET value = true WHERE key = 'gateway_guard_enforce';  (insert the row first if absent)
--    This stops accidental/bug bypass. It does NOT stop an attacker who can run arbitrary SQL on the same connection.
CREATE OR REPLACE FUNCTION sarathi_audit_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'AuditLog is append-only (% blocked)', TG_OP USING ERRCODE = '42501';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "AuditLog_append_only" BEFORE UPDATE OR DELETE ON "AuditLog"
FOR EACH ROW EXECUTE FUNCTION sarathi_audit_immutable();

CREATE OR REPLACE FUNCTION sarathi_gateway_guard() RETURNS trigger AS $$
DECLARE enforce boolean;
BEGIN
  IF current_setting('sarathi.gw', true) = '1' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  SELECT "value" INTO enforce FROM "SystemFlag" WHERE "key" = 'gateway_guard_enforce';
  IF COALESCE(enforce, false) THEN
    RAISE EXCEPTION 'Direct % on "%" outside the Safe Write Gateway', TG_OP, TG_TABLE_NAME USING ERRCODE = '42501';
  END IF;
  RAISE WARNING 'sarathi gateway guard (shadow): direct % on "%"', TG_OP, TG_TABLE_NAME;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "Sale_gateway_guard" BEFORE INSERT OR UPDATE OR DELETE ON "Sale" FOR EACH ROW EXECUTE FUNCTION sarathi_gateway_guard();
CREATE TRIGGER "Expense_gateway_guard" BEFORE INSERT OR UPDATE OR DELETE ON "Expense" FOR EACH ROW EXECUTE FUNCTION sarathi_gateway_guard();
CREATE TRIGGER "CreditTransaction_gateway_guard" BEFORE INSERT OR UPDATE OR DELETE ON "CreditTransaction" FOR EACH ROW EXECUTE FUNCTION sarathi_gateway_guard();
CREATE TRIGGER "StockMovement_gateway_guard" BEFORE INSERT OR UPDATE OR DELETE ON "StockMovement" FOR EACH ROW EXECUTE FUNCTION sarathi_gateway_guard();
CREATE TRIGGER "Product_quantity_gateway_guard" BEFORE UPDATE OF "quantity" ON "Product" FOR EACH ROW EXECUTE FUNCTION sarathi_gateway_guard();
