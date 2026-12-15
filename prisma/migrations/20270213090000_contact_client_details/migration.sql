-- What a business keeps about its client besides the number (owner, 2026-12-13, mockup «Необязательные
-- поля клиента и Ad günləri», «Давай»): their Instagram, where they heard of the business, the person
-- they prefer to be served by, and when they were last wished a happy birthday. The birthday itself is
-- the column that was already there ("dateOfBirth"); a birthday given without a year is kept under 1604,
-- as address books do (src/lib/contacts/birthday.ts).
--
-- All four are optional; the previous release neither reads nor writes them.
ALTER TABLE "contacts"
  ADD COLUMN "instagram" TEXT,
  ADD COLUMN "heardFrom" TEXT,
  ADD COLUMN "preferredHostUserId" TEXT,
  ADD COLUMN "birthdayGreetedAt" TIMESTAMP(3);

ALTER TABLE "contacts"
  ADD CONSTRAINT "contacts_preferredHostUserId_fkey"
  FOREIGN KEY ("preferredHostUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
