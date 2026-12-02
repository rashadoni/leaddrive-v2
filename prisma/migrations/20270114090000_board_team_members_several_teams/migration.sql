-- A person may be in several board teams, with a role in each (Zeytun, 2026-12-02: «она не может
-- добавлять в несколько»; owner: «Да, делай»). Only the indexes change: every row stays as it is.
DROP INDEX IF EXISTS "board_team_members_userId_key";
CREATE UNIQUE INDEX "board_team_members_teamId_userId_key" ON "board_team_members"("teamId", "userId");
CREATE INDEX "board_team_members_userId_idx" ON "board_team_members"("userId");
