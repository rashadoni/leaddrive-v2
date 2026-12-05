-- «Ваш текст» of a ready-made contract template (owner 2026-12-05, mock «Договоры: четыре экрана» — «Давай»).
--
-- A ready-made template lives in the code (src/lib/clm/starter-templates.ts) and could not be changed: a person
-- took a copy, and the ready-made one stayed beside it in the library and in «Новый договор». Now «Изменить» on a
-- ready-made template saves the organization's own wording as a row that names the template it replaces. One per
-- organization and ready-made template; rows of the organization's own keep NULL, which a unique index does not
-- compare.
--
-- Additive: a nullable column the previous build neither reads nor writes. Copies taken before this day are not
-- linked — they stay templates of the organization's own.
ALTER TABLE "contract_templates" ADD COLUMN "starterKey" TEXT;
CREATE UNIQUE INDEX "contract_templates_organizationId_starterKey_key" ON "contract_templates"("organizationId", "starterKey");
