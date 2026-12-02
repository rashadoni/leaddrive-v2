-- A board team's own task types and the boards it works on (Zeytun, 2026-12-02: Nazrin could not
-- find where to add a «Type» — in Bordio a team kept its own list; owner: «Да, по командам»,
-- mock — «Давай»). See schema.prisma BoardTeam.taskTypes and Division.boardTeamId.
--
-- taskTypes: TaskType.name values in the team's order. Empty = the team chose nothing, and its
-- boards offer every type, as before. Nothing is backfilled: every board keeps today's list.
ALTER TABLE "board_teams" ADD COLUMN "taskTypes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

-- boardTeamId: the team a top-level board (a department or a board with no department) belongs
-- to; a section board follows its department. Deleting the team only unlinks the board.
ALTER TABLE "divisions" ADD COLUMN "boardTeamId" TEXT;
ALTER TABLE "divisions" ADD CONSTRAINT "divisions_boardTeamId_fkey"
  FOREIGN KEY ("boardTeamId") REFERENCES "board_teams"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "divisions_boardTeamId_idx" ON "divisions"("boardTeamId");

-- The team and the board MUST belong to the same organization: the FK proves the team row exists,
-- not that it is the same tenant's (the coherence-trigger pattern of divisions_parent_coherence).
-- The lookup runs under the caller's row-level security, so another tenant's team does not resolve.
CREATE OR REPLACE FUNCTION divisions_board_team_coherence_fn()
RETURNS TRIGGER AS $$
DECLARE
  team_org_id TEXT;
BEGIN
  IF NEW."boardTeamId" IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT "organizationId" INTO team_org_id FROM "board_teams" WHERE "id" = NEW."boardTeamId";
  IF team_org_id IS NULL THEN
    RAISE EXCEPTION 'divisions.boardTeamId "%" does not resolve', NEW."boardTeamId"
      USING ERRCODE = 'check_violation';
  END IF;
  IF team_org_id <> NEW."organizationId" THEN
    RAISE EXCEPTION 'divisions: board team "%" belongs to org "%" but division references org "%"',
      NEW."boardTeamId", team_org_id, NEW."organizationId"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS divisions_board_team_coherence_trigger ON "divisions";
CREATE TRIGGER divisions_board_team_coherence_trigger
  BEFORE INSERT OR UPDATE OF "boardTeamId", "organizationId" ON "divisions"
  FOR EACH ROW
  EXECUTE FUNCTION divisions_board_team_coherence_fn();
