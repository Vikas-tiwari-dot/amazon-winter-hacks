-- Removes the guards only (no data touched). Safe to run at any time.
DROP TRIGGER IF EXISTS "Product_quantity_gateway_guard" ON "Product";
DROP TRIGGER IF EXISTS "StockMovement_gateway_guard" ON "StockMovement";
DROP TRIGGER IF EXISTS "CreditTransaction_gateway_guard" ON "CreditTransaction";
DROP TRIGGER IF EXISTS "Expense_gateway_guard" ON "Expense";
DROP TRIGGER IF EXISTS "Sale_gateway_guard" ON "Sale";
DROP TRIGGER IF EXISTS "AuditLog_append_only" ON "AuditLog";
DROP FUNCTION IF EXISTS sarathi_gateway_guard();
DROP FUNCTION IF EXISTS sarathi_audit_immutable();
