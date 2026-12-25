-- ERP card 025, rule B-313: a document that takes goods is asked about the stock of its own moment alone. A sale entered
-- with an earlier day is posted when the goods were there on that day, whatever the later days come to; the total of a
-- warehouse may then stand below zero until the later documents are put right.
--
-- What takes goods away the other way — a receipt cancelled, marked or corrected downwards — is still refused when the
-- total would go below zero: the application asks about every later month (src/lib/erp/posting-store.ts).
--
-- The constraint keeps its name: the release that is running while this is applied names it in SET CONSTRAINTS.
SET LOCAL lock_timeout = '3s';

-- «Кол-во учет» of a stocktaking repeats what the books hold, below zero as well.
ALTER TABLE "erp_document_lines" DROP CONSTRAINT "erp_document_lines_accounted_check";

DROP TRIGGER wh_balances_not_below_zero ON "wh_balances";
DROP FUNCTION wh_balance_not_below_zero();

CREATE FUNCTION wh_stock_move_is_there() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_left numeric;
  v_done numeric;
BEGIN
  SELECT b."quantity" INTO v_left FROM public."wh_balances" b
   WHERE b."organizationId" = NEW."organizationId" AND b."legalEntityId" = NEW."legalEntityId" AND b."itemId" = NEW."itemId" AND b."warehouseId" = NEW."warehouseId";
  v_left := COALESCE(v_left, 0);
  -- Counted back from the total: a document of today reads nothing of the book.
  IF NEW."direction" = 'out' THEN
    v_left := v_left - COALESCE((
      SELECT SUM(CASE m."direction" WHEN 'in' THEN m."quantity" ELSE -m."quantity" END) FROM public."wh_stock_moves" m
       WHERE m."organizationId" = NEW."organizationId" AND m."legalEntityId" = NEW."legalEntityId" AND m."warehouseId" = NEW."warehouseId" AND m."itemId" = NEW."itemId"
         AND m."date" > NEW."date"), 0);
  END IF;
  IF v_left >= 0 THEN RETURN NULL; END IF;
  IF COALESCE((SELECT "allowNegativeStock" FROM public."erp_posting_settings" WHERE "organizationId" = NEW."organizationId"), false) THEN RETURN NULL; END IF;
  -- A storno and the same quantity again took nothing: only what this transaction did to the document's own lines counts.
  SELECT SUM(m."quantity") INTO v_done FROM public."wh_stock_moves" m
   WHERE m."organizationId" = NEW."organizationId" AND m."documentId" = NEW."documentId" AND m."txid" = pg_current_xact_id()
     AND m."legalEntityId" = NEW."legalEntityId" AND m."warehouseId" = NEW."warehouseId" AND m."itemId" = NEW."itemId" AND m."direction" = NEW."direction"
     AND (NEW."direction" = 'in' OR m."date" = NEW."date");
  IF (NEW."direction" = 'out' AND v_done > 0) OR (NEW."direction" = 'in' AND v_done < 0) THEN
    RAISE EXCEPTION 'ERP_NEGATIVE_STOCK' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$$;

-- Asked at the end of the transaction, or when the posting asks for it at once (SET CONSTRAINTS … IMMEDIATE), and only
-- of the lines that take goods away: an opening stock of thousands of rows asks nothing.
CREATE CONSTRAINT TRIGGER wh_balances_not_below_zero AFTER INSERT ON "wh_stock_moves"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN ((NEW."direction" = 'out' AND NEW."quantity" > 0) OR (NEW."direction" = 'in' AND NEW."quantity" < 0))
  EXECUTE FUNCTION wh_stock_move_is_there();
