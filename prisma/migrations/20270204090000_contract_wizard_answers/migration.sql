-- Editing a contract is the same four steps as making it (owner 2026-12-09, mock «Правка договора и ошибки на месте»,
-- «Давай»): what «Новый договор» was answered stays with the contract, so the pencil opens the steps with it. Additive:
-- null for every contract so far — their template's questions are asked once again.
ALTER TABLE "contracts" ADD COLUMN "wizardAnswers" JSONB;
