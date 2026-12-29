-- ERP card 047e (rule B-615): the number of the company's last own barcode. It only grows: a code taken off a product is not given to another one.
-- The codes themselves are the cash desk's list, "pos_barcodes".
ALTER TABLE "erp_posting_settings" ADD COLUMN "lastItemCode" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "erp_posting_settings" ADD CONSTRAINT "erp_posting_settings_item_code_check" CHECK ("lastItemCode" BETWEEN 0 AND 2000000000);
