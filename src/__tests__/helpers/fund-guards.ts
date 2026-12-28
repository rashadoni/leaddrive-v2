import { readFileSync } from "node:fs"
import path from "node:path"

const ROOT = process.cwd()

/** The fund ledger's guards as the pilot migration writes them: its functions and triggers, not a copy. */
export function fundGuards(): string {
  const pilot = readFileSync(path.join(ROOT, "prisma/migrations/20260901100000_fund_event_source_pilot/migration.sql"), "utf8")
  const from = pilot.indexOf("CREATE OR REPLACE FUNCTION fund_balance_projections_coherence_fn()")
  const to = pilot.indexOf("-- This row commits atomically")
  const foundation = readFileSync(path.join(ROOT, "prisma/migrations/20260901090000_event_platform_foundation/migration.sql"), "utf8")
  const truncate = foundation.slice(
    foundation.indexOf("CREATE OR REPLACE FUNCTION event_platform_reject_truncate_fn()"),
    foundation.indexOf("CREATE TRIGGER event_platform_cutover_gates_reject_truncate_trigger"),
  )
  if (from < 0 || to < 0 || !truncate) throw new Error("the fund guards were not found in their migrations")
  // public.gen_random_uuid(): pgcrypto, as the production database has it. The event tables take their ids from the
  // database, as their migrations made them; the schema's @default(uuid()) is the client's, which db push does not write.
  const ids = ["fund_balance_projections", "domain_events", "event_aggregate_heads", "event_outbox"]
    .map((table) => `ALTER TABLE "${table}" ALTER COLUMN "id" SET DEFAULT public.gen_random_uuid();`).join("\n")
  return `CREATE EXTENSION IF NOT EXISTS pgcrypto;\n${ids}\n${truncate}\n${pilot.slice(from, to)}`
}
