-- «Сценарий продаж» прямо в сделке (владелец 2026-12-13, макет «План касаний в сделке» — «Давай»).
-- Готовый план, запущенный со сделки, становится сценарием компании ОДИН раз: ключ образца уникален в организации.
ALTER TABLE "sales_sequences" ADD COLUMN "templateKey" TEXT;
CREATE UNIQUE INDEX "sales_sequences_organizationId_templateKey_key" ON "sales_sequences"("organizationId", "templateKey");
-- Чем кончился каждый шаг человека в сценарии — и то, что нужно, чтобы вернуть ошибочное нажатие.
ALTER TABLE "sequence_enrollments" ADD COLUMN "stepLog" JSONB NOT NULL DEFAULT '[]';
