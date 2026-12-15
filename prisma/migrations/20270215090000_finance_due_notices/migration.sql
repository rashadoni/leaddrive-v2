-- Which due date of a bill or of an invoice the finance notices already told of: that it passed
-- ("overdueToldFor") and that it was coming ("dueSoonToldFor"). src/lib/finance/due-notices.ts.
ALTER TABLE "bills" ADD COLUMN "overdueToldFor" TIMESTAMP(3), ADD COLUMN "dueSoonToldFor" TIMESTAMP(3);
ALTER TABLE "invoices" ADD COLUMN "overdueToldFor" TIMESTAMP(3), ADD COLUMN "dueSoonToldFor" TIMESTAMP(3);

-- What is overdue on the day this is released is not news: without this every organization's first
-- morning would bring all of its old debts. A draft is left alone — sent later, it is told of like any other.
-- The tables are under FORCE ROW LEVEL SECURITY, where a migration's UPDATE sees no rows.
DO $$
DECLARE
  target text;
  had_rls boolean;
  had_force_rls boolean;
BEGIN
  FOREACH target IN ARRAY ARRAY['bills', 'invoices'] LOOP
    SELECT relrowsecurity, relforcerowsecurity INTO had_rls, had_force_rls
    FROM pg_class WHERE oid = format('%I', target)::regclass;

    EXECUTE format('ALTER TABLE %I DISABLE ROW LEVEL SECURITY', target);
    EXECUTE format(
      'UPDATE %I SET "overdueToldFor" = "dueDate"
       WHERE "balanceDue" > 0
         AND "status" IN (''pending'', ''sent'', ''viewed'', ''partially_paid'', ''overdue'')
         AND "dueDate" < date_trunc(''day'', now() AT TIME ZONE ''UTC'')', target);

    IF had_rls THEN EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', target); END IF;
    IF had_force_rls THEN
      EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', target);
    ELSE
      EXECUTE format('ALTER TABLE %I NO FORCE ROW LEVEL SECURITY', target);
    END IF;
  END LOOP;
END $$;
