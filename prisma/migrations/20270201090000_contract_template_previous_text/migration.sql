-- «Əvvəlki mətni qaytar» of a contract template (owner 2026-12-08, after «Word faylı ilə əvəz et» was found to be
-- a one-way door: a template of the organization's own, replaced by a Word file and saved, had no way back).
--
-- The text a template had before a Word file replaced it is kept beside the new one — its name, description,
-- clauses, questions, type and duration, with who replaced it and when. Taking the replacement back swaps the two,
-- so that is itself undone the same way. One step, not a history: the next replacement keeps the text it replaces.
--
-- Additive: a nullable column the previous build neither reads nor writes.
ALTER TABLE "contract_templates" ADD COLUMN "previousText" JSONB;
