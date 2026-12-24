-- «Напомнить» on a survey's answers (owner 2026-12-24, «Давай, строй»): somebody who has not answered is written to once
-- more, with the same link. The day it was done stands on the invitation, so a second press writes to nobody again.
ALTER TABLE "survey_invitations" ADD COLUMN "remindedAt" TIMESTAMP(3);
