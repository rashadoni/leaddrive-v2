/**
 * The ledger asks the rules of accounts once for a stretch of days a rule holds (20270515090000_erp_account_lookup_speed), not once
 * for every entry. Not one entry may stand elsewhere for it: the function before the change and the function after it read the same
 * six thousand facts of every kind — random days, rules with later revisions and without an account, own accounts, currencies — and
 * answer the same rows. A copy spoiled on purpose, which does not see a rule on its first day, is told apart: the comparison sees.
 *
 * Bare tables: what is compared is two readings, so the checks that keep the books are not needed here and random facts would not
 * pass them. The functions are taken from the migrations as they stand.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { readdirSync, readFileSync } from "node:fs"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { PrismaClient, type Prisma } from "@prisma/client"

const adminUrl = process.env.ERP_TEST_DATABASE_URL
const THIS = "20270515090000_erp_account_lookup_speed"
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")

function sql(url: string, statement: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, "db", "execute", "--url", url, "--stdin"], { input: statement, encoding: "utf8", timeout: 120_000 })
  if (result.status !== 0) throw new Error(`prisma failed: ${String(result.stderr || result.stdout).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
}

const migrations = readdirSync("prisma/migrations").filter((name) => /^\d{14}_erp_/.test(name)).sort()
/** The last definition of a function in the migrations before `before`. */
function definition(name: string, before = "99999999999999"): string {
  for (const migration of migrations.filter((one) => one < before).reverse()) {
    const text = readFileSync(`prisma/migrations/${migration}/migration.sql`, "utf8")
    const found = new RegExp(`CREATE (?:OR REPLACE )?FUNCTION (?:public\\.)?${name}\\([\\s\\S]*?AS (\\$\\w*\\$)[\\s\\S]*?\\1[^;]*;`).exec(text)
    if (found) return found[0].replace(/^CREATE FUNCTION/, "CREATE OR REPLACE FUNCTION")
  }
  throw new Error(`no definition of ${name}`)
}
const as = (text: string, name: string) => text.replace(/FUNCTION (?:public\.)?acc_reflection_live\(/, `FUNCTION public.${name}(`)

const TABLES = `
CREATE TABLE erp_account_rules ("organizationId" text, id text, role text, "legalEntityId" text, "groupKey" text, "validFrom" date, revision integer, "accountCode" text);
CREATE TABLE erp_accounting_policies ("organizationId" text, "legalEntityId" text, "validFrom" date, "vatAccount" text);
CREATE TABLE products (id text, "organizationId" text, "erpKind" text);
CREATE TABLE wh_stock_moves ("organizationId" text, "documentId" text, "itemId" text, date timestamp(0), quantity numeric(15,3));
CREATE TABLE erp_facts ("organizationId" text, "documentId" text, "legalEntityId" text, kind text, date timestamp(0), amount numeric(18,2), quantity numeric(15,3), "itemId" text, "itemGroupId" text, "costItemId" text,
  "layerId" text, account text, "vatRate" text, "rulesDay" text, "placeId" text, "placeAccount" text, "otherPlaceId" text, "contractId" text, "settlementDocumentId" text, "cashFlowItemId" text, "otherContractId" text, "otherDocumentId" text, currency text);`

/** Every kind of a fact the function knows, read out of the function itself: a new one is tried without a word here. */
const kindsOf = (text: string) => [...new Set([...text.matchAll(/\('([a-z]+\.[A-Za-z]+)', '/g)].map((one) => one[1]))]

const filled = (kinds: string[]) => `
SELECT setseed(0.4231);
CREATE FUNCTION pick(a text[]) RETURNS text LANGUAGE sql VOLATILE AS $$ SELECT a[1 + floor(random() * array_length(a, 1))::int] $$;
INSERT INTO products SELECT 'p' || i, 'o' || (i % 4), pick(ARRAY['goods', 'materials', 'services', 'product', 'equipment', NULL]) FROM generate_series(1, 160) i;
INSERT INTO erp_account_rules SELECT 'o' || floor(random() * 3)::int, 'r' || i, role, pick(ARRAY['', 'e1', 'e2']),
    CASE WHEN role = 'money' THEN pick(ARRAY['', 'cash', 'b1', 'b2']) WHEN role IN ('supplier', 'advanceOut', 'customer', 'advanceIn') THEN '' ELSE pick(ARRAY['', 'goods', 'materials', 'services', 'product', 'equipment']) END,
    CASE WHEN random() < 0.2 THEN DATE '0001-01-01' ELSE DATE '2026-01-01' + floor(random() * 40)::int * 9 END, 1 + floor(random() * 3)::int, CASE WHEN random() < 0.12 THEN NULL ELSE 'A' || i END
  FROM (SELECT i, pick(ARRAY['stock', 'income', 'expense', 'inputVat', 'saleVat', 'supplier', 'advanceOut', 'customer', 'advanceIn', 'money']) AS role FROM generate_series(1, 540) i) z;
DELETE FROM erp_account_rules a USING erp_account_rules b WHERE a.ctid < b.ctid
   AND (a."organizationId", a.role, a."legalEntityId", a."groupKey", a."validFrom", a.revision) = (b."organizationId", b.role, b."legalEntityId", b."groupKey", b."validFrom", b.revision);
INSERT INTO erp_accounting_policies SELECT 'o' || o, 'e' || e, DATE '2026-01-01' + m * 60, 'V' || o || e || m FROM generate_series(0, 3) o, generate_series(1, 2) e, generate_series(0, 4) m;
INSERT INTO erp_facts SELECT 'o' || floor(random() * 4)::int, 'd' || floor(random() * 300)::int, pick(ARRAY['e1', 'e2', 'e3']), pick(ARRAY[${kinds.map((kind) => `'${kind}'`).join(", ")}]), TIMESTAMP '2025-12-20' + random() * INTERVAL '390 days',
    (random() * 900 - 200)::numeric(18,2), CASE WHEN random() < 0.5 THEN (random() * 9)::numeric(15,3) END, pick(ARRAY['', 'p' || floor(random() * 170)::int, NULL]), pick(ARRAY['', 'g1']), pick(ARRAY['', 'c1']), pick(ARRAY['', 'l1']),
    CASE WHEN random() < 0.5 THEN '' ELSE 'F' || floor(random() * 9)::int END, pick(ARRAY['', '18', '0']), CASE WHEN random() < 0.25 THEN to_char(DATE '2025-12-25' + floor(random() * 380)::int, 'YYYY-MM-DD') ELSE '' END,
    pick(ARRAY['', 'cash', 'b1', 'b2']), CASE WHEN random() < 0.5 THEN '' ELSE 'P' || floor(random() * 9)::int END, pick(ARRAY['', 'cash', 'b1']), pick(ARRAY['', 'k1']), pick(ARRAY['', 's1', 's2']), '', '', pick(ARRAY['', 'q1']), pick(ARRAY['', '', 'USD', 'EUR'])
  FROM generate_series(1, 6000) i;
INSERT INTO wh_stock_moves SELECT "organizationId", "documentId", "itemId", date, 1 FROM erp_facts WHERE kind = 'purchase.goods' AND "itemId" IS NOT NULL;
ANALYZE;`

describe.skipIf(!adminUrl)("the accounts of the ledger, found once for a stretch of days", () => {
  const name = `erp_account_lookup_${process.pid}`
  const url = adminUrl ? Object.assign(new URL(adminUrl), { pathname: `/${name}` }).toString() : ""
  let db: PrismaClient

  beforeAll(async () => {
    // Two versions of one day are compared; the latest one, whatever it has learned since, is only asked how often it calls the rules.
    const after = definition("acc_reflection_live", `${THIS}~`), before = definition("acc_reflection_live", THIS)
    expect(after).not.toBe(before)
    const spoiled = after.replaceAll("s.since <= ", "s.since < ")
    sql(adminUrl!, `CREATE DATABASE "${name}"`)
    sql(url, [TABLES, ...["acc_program_account", "acc_split_vat_account", "acc_in_currency", "acc_account_for"].map((one) => definition(one)), as(before, "acc_before"), as(after, "acc_after"), as(spoiled, "acc_spoiled"), as(definition("acc_reflection_live"), "acc_now"), filled(kindsOf(after))].join("\n"))
    db = new PrismaClient<Prisma.PrismaClientOptions>({ datasources: { db: { url } } })
  }, 180_000)
  afterAll(async () => {
    await db?.$disconnect()
    if (adminUrl) sql(adminUrl, `DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`)
  }, 60_000)

  const apart = async (one: string, other: string, args: string) => {
    const [row] = await db.$queryRawUnsafe<{ rows: number; lost: number; came: number }[]>(`
      WITH a AS MATERIALIZED (SELECT * FROM ${one}(${args})), b AS MATERIALIZED (SELECT * FROM ${other}(${args}))
      SELECT (SELECT count(*) FROM a)::int AS "rows", (SELECT count(*) FROM (TABLE a EXCEPT ALL TABLE b) z)::int AS "lost", (SELECT count(*) FROM (TABLE b EXCEPT ALL TABLE a) z)::int AS "came"`)
    return row
  }
  const ALL = "DATE '0001-01-01', DATE '9999-12-30'"

  it("every entry stands on the account it stood on: four companies, the last of them without a rule of its own", async () => {
    for (const org of ["o0", "o1", "o2", "o3"]) {
      const { rows, lost, came } = await apart("acc_before", "acc_after", `'${org}', ${ALL}`)
      expect(rows, org).toBeGreaterThan(700)
      expect({ org, lost, came }).toEqual({ org, lost: 0, came: 0 })
    }
  }, 60_000)

  it("so it is for a month and for one document", async () => {
    for (const month of ["01", "05", "12"]) expect(await apart("acc_before", "acc_after", `'o1', DATE '2026-${month}-01', DATE '2026-${month}-28'`), month).toMatchObject({ lost: 0, came: 0 })
    for (const document of ["d1", "d7", "d120"]) expect(await apart("acc_before", "acc_after", `'o1', ${ALL}, '${document}'`), document).toMatchObject({ lost: 0, came: 0 })
  }, 60_000)

  it("the comparison sees a rule missed on its first day", async () => {
    let seen = 0
    for (const org of ["o0", "o1", "o2"]) seen += (await apart("acc_before", "acc_spoiled", `'${org}', ${ALL}`)).lost
    expect(seen).toBeGreaterThan(0)
  }, 60_000)

  it("the rules are asked by questions, not by entries", async () => {
    const calls = await db.$transaction(async (tx) => {
      await tx.$executeRawUnsafe("SET LOCAL track_functions = 'all'")
      // The company whose rules never change: ten roles, a few kinds of goods and places of money, three organizations.
      await tx.$queryRawUnsafe(`SELECT count(*) FROM acc_now('o3', ${ALL})`)
      return tx.$queryRawUnsafe<{ calls: number }[]>("SELECT calls::int AS calls FROM pg_stat_xact_user_functions WHERE funcname = 'acc_account_for'")
    }, { timeout: 30_000 })
    expect(calls[0].calls).toBeGreaterThan(0)
    expect(calls[0].calls).toBeLessThan(200)
  }, 60_000)
})
