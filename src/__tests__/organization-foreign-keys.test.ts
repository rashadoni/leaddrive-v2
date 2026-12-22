import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"

import { organizationForeignKeys } from "./helpers/organization-foreign-keys"

/**
 * Deleting an organization relies on the database: every tenant table has a
 * foreign key to `organizations` with ON DELETE CASCADE. Since 2026-12-22 the
 * schema declares only the relations code goes through (see model Organization),
 * so nothing in Prisma notices a new table whose key was forgotten. This does.
 */

const ROOT = process.cwd()

/** Tables that carry an organizationId and have no key of their own to `organizations`, as of 2026-12-22.
 *  They go with a parent row, or stand outside the cascade on purpose (identity_*). Not a list to extend. */
const NO_KEY_OF_THEIR_OWN = [
  "budget_lines", "channel_configs", "contract_redlines", "erp_legal_entity_signers", "identity_accounts",
  "identity_actor_bindings", "identity_application_grants", "identity_application_memberships", "identity_events",
  "identity_onboarding_intents", "identity_phone_claims", "identity_phone_proof_outbox", "identity_phone_proofs",
  "identity_phone_reservations", "kb_categories", "pricing_categories", "pricing_groups", "project_tasks",
  "task_collaborators", "ticket_attachments", "tickets", "whatsapp_campaign_deliveries",
]

/** Made by `db push` before the migrations began: production has the key (none of them is among the gaps of
 *  docs/isms/evidence/2026-08-26-tenant-delete-cascade-gaps.txt), no migration says so. Not a list to extend. */
const KEY_OLDER_THAN_THE_MIGRATIONS = [
  "accounting_imports", "accounting_integrations", "bill_payments", "bills", "budget_approval_comments",
  "budget_cost_types", "budget_department_owners", "budget_departments", "budget_plans", "cash_flow_alerts",
  "cash_flow_entries", "currency_rate_history", "custom_domains", "expense_forecasts", "fund_rules",
  "fund_transactions", "funds", "invoice_payments", "invoices", "lead_assignment_rules", "plan_requests",
  "recurring_invoices", "rolling_forecast_months", "sales_forecasts", "task_checklists", "task_comments", "ticket_macros",
]

type Model = { name: string; table: string; tenant: boolean; related: boolean }

function models(): Model[] {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  return [...schema.matchAll(/^model (\w+) \{\n([\s\S]*?)^\}/gm)].map(([, name, body]) => ({
    name,
    table: body.match(/@@map\("([^"]+)"\)/)?.[1] ?? name,
    tenant: /^\s+organizationId\s/m.test(body),
    related: /^\s+\w+\s+Organization\??\s+@relation\(/m.test(body),
  }))
}

function listed(): string[] {
  const array = organizationForeignKeys().match(/ARRAY\[([\s\S]*?)\n\s*\]/)?.[1] ?? ""
  return [...array.matchAll(/'(\w+)'/g)].map((match) => match[1])
}

const NAME = String.raw`(?:"?public"?\.)?"?(\w+)"?`
const TO_ORGANIZATIONS = String.raw`REFERENCES\s+(?:"?public"?\.)?"?organizations"?\s*\(\s*"?id"?\s*\)([^,;\n]*(?:\n\s*ON [^,;\n]*)*)`

/** The tables whose migration gives them a cascading key on organizationId alone. */
export function tablesWithCascadingKey(sql: string): Set<string> {
  const text = sql.replace(/--[^\n]*/g, "")
  const found = new Set<string>()
  const key = new RegExp(String.raw`(?:FOREIGN KEY\s*\(\s*"organizationId"\s*\)|"organizationId"\s[^,\n]*?)\s*${TO_ORGANIZATIONS}`, "gi")
  const cascades = (body: string) => [...body.matchAll(key)].some((match) => /ON DELETE CASCADE/i.test(match[1]))
  for (const [, table, body] of text.matchAll(new RegExp(String.raw`CREATE TABLE (?:IF NOT EXISTS )?${NAME}\s*\(([\s\S]*?)\n\s*\)\s*;`, "gi"))) {
    if (cascades(body)) found.add(table)
  }
  for (const [, table, body] of text.matchAll(new RegExp(String.raw`ALTER TABLE (?:IF EXISTS )?(?:ONLY )?${NAME}\s([^;]*);`, "gi"))) {
    if (cascades(body)) found.add(table)
  }
  // 20260827090000_tenant_delete_cascades: one statement for a list of names.
  if (/ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY \("organizationId"\)\s+REFERENCES organizations\(id\) ON DELETE CASCADE/.test(text)) {
    for (const [, table] of text.matchAll(/^\s+'(\w+)',?$/gm)) found.add(table)
  }
  return found
}

function tablesWithCascadingKeyInMigrations(): Set<string> {
  const directory = path.join(ROOT, "prisma/migrations")
  const found = new Set<string>()
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    for (const table of tablesWithCascadingKey(readFileSync(path.join(directory, entry.name, "migration.sql"), "utf8"))) found.add(table)
  }
  return found
}

describe("the keys to organizations the schema does not declare", () => {
  it("names every tenant table that has no relation to Organization, and only those", () => {
    const names = listed()
    expect(names).toEqual([...new Set(names)].sort())
    const undeclared = models().filter((model) => model.tenant && !model.related).map((model) => model.table)
    // A table is missing here: give it a foreign key with ON DELETE CASCADE in its migration and add its name
    // to scripts/ci/organization-foreign-keys.sql. A table is too many: it gained a relation or left the schema.
    expect([...names, ...NO_KEY_OF_THEIR_OWN].sort()).toEqual(undeclared.sort())
  })

  it("finds each of them made by a migration, deleting the rows with the organization", () => {
    const made = tablesWithCascadingKeyInMigrations()
    expect(listed().filter((table) => !made.has(table))).toEqual(KEY_OLDER_THAN_THE_MIGRATIONS)
  })

  it("reads a migration the way the check above needs", () => {
    expect([...tablesWithCascadingKey(`
      CREATE TABLE "kept" (
        "id" TEXT NOT NULL,
        "organizationId" TEXT NOT NULL,
        CONSTRAINT "kept_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id")
          ON DELETE CASCADE ON UPDATE CASCADE
      );
      CREATE TABLE inline_key (
        id text PRIMARY KEY,
        "organizationId" text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE
      );
      CREATE TABLE "restricted" (
        "organizationId" TEXT NOT NULL REFERENCES "organizations"("id") ON DELETE RESTRICT
      );
      CREATE TABLE "forgotten" (
        "organizationId" TEXT NOT NULL
      );
      -- ALTER TABLE "commented" ADD CONSTRAINT "x" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE;
      ALTER TABLE "later" ADD CONSTRAINT "later_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    `)].sort()).toEqual(["inline_key", "kept", "later"])
  })

  it("is applied by every test that pushes the schema and then deletes an organization", () => {
    const directory = path.join(ROOT, "src/__tests__")
    const silent = readdirSync(directory)
      .filter((name) => name.endsWith(".test.ts"))
      .filter((name) => {
        const source = readFileSync(path.join(directory, name), "utf8")
        return /"db",\s*"push"/.test(source)
          && /hardDeleteTenant\(|purgeScheduledTenants\(|\borganization\.delete(?:Many)?\(|DELETE FROM "?organizations\b/i.test(source)
          && !source.includes("organizationForeignKeys()")
      })
    // Its database has no cascade from organizations: call sql(url, organizationForeignKeys()) after the push.
    expect(silent).toEqual([])
  })
})
