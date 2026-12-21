-- The organisation's own fields on a company (owner 2026-12-13, mock «Свои поля у компаний» —
-- «Давай»). Such a field could be defined in Settings since the first migration, and the page
-- promised it would appear in the form, but a company had nowhere to keep the value.
--
-- companies.customFields: { fieldName: value }, the same shape as deals.customFields
-- (20270121090000_deal_own_fields). A constant default, so the column is added without rewriting
-- the table; nothing is backfilled.
ALTER TABLE "companies" ADD COLUMN "customFields" JSONB NOT NULL DEFAULT '{}';
