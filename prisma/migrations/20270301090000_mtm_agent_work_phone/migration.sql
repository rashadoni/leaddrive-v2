-- «Kabinetim» step 3b (owner 2026-12-21, «Начинай шаг 3б»; mock «Панель, карточка сотрудника, SİMA»: «Əməkdaşlar —
-- şöbələr və iş telefonları»).
--
--   mtm_agents.workPhone — the number colleagues call at work, written by HR on the employee card and shown to the
--     company's employees in «Kabinetim» → «Əməkdaşlar». The sign-in phone (`phone`) is the person's own and is
--     never shown there, so the directory says nothing a person did not put on their card for colleagues.
--
-- Additive: a new nullable column the previous build neither reads nor writes.
ALTER TABLE "mtm_agents" ADD COLUMN "workPhone" VARCHAR(40);
ALTER TABLE "mtm_agents" ADD CONSTRAINT "mtm_agents_work_phone_check"
  CHECK ("workPhone" IS NULL OR ("workPhone" ~ '[0-9]' AND "workPhone" !~ '[\r\n]'));
