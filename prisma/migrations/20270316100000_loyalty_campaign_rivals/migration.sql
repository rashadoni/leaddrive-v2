-- Receipt campaigns: the competitors' products the company marked on its receipts, for the «Qiymətlər» tab.
-- They are not a rule of the campaign (no receipt and no prize depends on them), so the lock on the rules of a
-- started campaign does not know them.
SET lock_timeout = '3s';

ALTER TABLE "loyalty_campaigns" ADD COLUMN "rivals" JSONB NOT NULL DEFAULT '[]';
ALTER TABLE "loyalty_campaigns" ADD CONSTRAINT "loyalty_campaigns_rivals_check" CHECK (jsonb_typeof("rivals") = 'array');
