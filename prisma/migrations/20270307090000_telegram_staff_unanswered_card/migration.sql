-- «Клиент без ответа N минут» in the employees' bot (src/lib/inbox/unanswered-alert-telegram.ts): the notice about one
-- customer is a card with «Götür», kept as a telegram_staff_actions row of its own kind. Its life uses the statuses the
-- table already knows: pending → running → done, or answered when a colleague took the conversation first.
ALTER TABLE "telegram_staff_actions" DROP CONSTRAINT IF EXISTS "telegram_staff_actions_kind_check";
ALTER TABLE "telegram_staff_actions"
  ADD CONSTRAINT "telegram_staff_actions_kind_check" CHECK ("kind" IN ('create_lead', 'create_task', 'ai_draft', 'approval_request', 'inbox_unanswered'));
