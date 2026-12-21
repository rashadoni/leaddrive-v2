-- A letter to or from the other side is a contract file of its own kind (owner 2026-12-02, mock «Договор после
-- подписи»: files of a contract show what they are — a signed scan, an attachment, a letter). A person chooses it
-- when adding a file; the letters CRM sends the other side are kept with it.
--
-- Additive: the previous build writes only the three earlier values.
ALTER TABLE "contract_files" DROP CONSTRAINT IF EXISTS "contract_files_purpose_check";
ALTER TABLE "contract_files"
    ADD CONSTRAINT "contract_files_purpose_check" CHECK ("purpose" IN ('attachment', 'signed_copy', 'termination_copy', 'letter'));
