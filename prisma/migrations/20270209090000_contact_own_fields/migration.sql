-- The organisation's own fields on a contact (owner 2026-12-13, docs/module-plans/own-fields.md):
-- contacts.customFields, { fieldName: value }, the same shape as companies.customFields
-- (20270207090000_company_own_fields). A constant default, so the column is added without
-- rewriting the table; nothing is backfilled.
ALTER TABLE "contacts" ADD COLUMN "customFields" JSONB NOT NULL DEFAULT '{}';
