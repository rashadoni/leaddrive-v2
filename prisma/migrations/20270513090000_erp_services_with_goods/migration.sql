-- A service in one receipt with the goods (card 047p): its cost lies in the price of the goods it came with, or on an account of its own.
ALTER TABLE "erp_document_lines" ADD COLUMN "intoPrice" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "erp_document_lines" ADD CONSTRAINT "erp_document_lines_into_price_check" CHECK (NOT "intoPrice" OR "costAccount" IS NULL AND "costItemId" IS NULL);
