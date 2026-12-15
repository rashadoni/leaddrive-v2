-- The organisation's own fields on a lead (owner 2026-12-13, docs/module-plans/own-fields.md):
-- leads.customFields, { fieldName: value }, the same shape as contacts.customFields
-- (20270209090000_contact_own_fields). A constant default, so the column is added without
-- rewriting the table; nothing is backfilled.
ALTER TABLE "leads" ADD COLUMN "customFields" JSONB NOT NULL DEFAULT '{}';
