-- The organisation's own fields on a deal (owner 2026-12-05, after the Dynamics 365 onboarding
-- recording: «это саас… чтоб и дистрибьютор мог под себя подстроить и владелец другого бизнеса
-- также под себя»; mock «Столбцы в списках» — «Да, начинай»). Own fields could be defined in
-- Settings for deals, companies, contacts and leads since the first migration, but only a task
-- had anywhere to keep their values.
--
-- deals.customFields: { fieldName: value }, the same shape as tasks.customFields. A constant
-- default, so the column is added without rewriting the table; nothing is backfilled.
ALTER TABLE "deals" ADD COLUMN "customFields" JSONB NOT NULL DEFAULT '{}';

-- How a field is filled, as in the recording: a red star (isRequired, already there), a blue
-- star — «желательно», never a refusal — and a lock: only an administrator changes the value
-- (the owner the same day: «изменяемые и неизменяемые поля также взял?»).
ALTER TABLE "custom_fields" ADD COLUMN "isRecommended" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "custom_fields" ADD COLUMN "adminOnly" BOOLEAN NOT NULL DEFAULT false;

-- One level at a time: a field is required or recommended, not both.
ALTER TABLE "custom_fields" ADD CONSTRAINT "custom_fields_requirement_check"
  CHECK (NOT ("isRequired" AND "isRecommended"));
