/**
 * The headroom check must count what `prisma generate` really receives. It is
 * run here on small schemas with the installed Prisma: a Prisma upgrade whose
 * wasm module is called differently turns this red, while the check itself only
 * warns — so it cannot fall silent unnoticed.
 */
import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterAll, describe, expect, it } from "vitest"

const ROOT = process.cwd()
const SCRIPT = path.join(ROOT, "scripts/ci/measure-prisma-dmmf.mjs")
const PRISMA_DIR = path.dirname(createRequire(path.join(ROOT, "package.json")).resolve("prisma/package.json"))
const scratch = mkdtempSync(path.join(tmpdir(), "prisma-dmmf-"))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

const HEAD = `datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}
generator client {
  provider = "prisma-client-js"
}
`
/** `related` tables with a relation to Company, the way the tenant tables had one to Organization. */
const schemaOf = (tables: number, related: boolean) => `${HEAD}
/// Şirkət — компания 🏢
model Company {
  id   String @id
  name String
${related ? Array.from({ length: tables }, (_, i) => `  t${i} T${i}[]`).join("\n") : ""}
}
${Array.from({ length: tables }, (_, i) => `model T${i} {
  id        String @id
  companyId String
${related ? "  company   Company @relation(fields: [companyId], references: [id], onDelete: Cascade)" : ""}
}`).join("\n")}
`

let files = 0
function run(schema: string, ...flags: string[]) {
  const file = path.join(scratch, `schema-${++files}.prisma`)
  writeFileSync(file, schema)
  const result = spawnSync(process.execPath, [SCRIPT, "--schema", file, ...flags], { cwd: ROOT, encoding: "utf8", timeout: 30_000 })
  return { status: result.status, out: `${result.stdout}${result.stderr}` }
}
const lengthOf = (schema: string) => JSON.parse(run(schema, "--json").out) as { models: number; length: number; limit: number; free: number }

describe("measure-prisma-dmmf", () => {
  it("counts the string Prisma would make: its own description of the schema, in UTF-16 units", async () => {
    const { measure } = await import(SCRIPT)
    const schema = schemaOf(3, true)
    const result = measure({ prismaDir: PRISMA_DIR, schemaPath: path.join(scratch, "in-process.prisma"), schema })
    const description = new TextDecoder().decode(result.bytes)
    expect(result.length).toBe(description.length)
    expect(new TextEncoder().encode(description).length).toBeGreaterThan(description.length)
    const dmmf = JSON.parse(description)
    expect(dmmf.datamodel.models.map((model: { name: string }) => model.name)).toEqual(["Company", "T0", "T1", "T2"])
    expect(dmmf.datamodel.models[0].documentation).toBe("Şirkət — компания 🏢")
    expect(dmmf.schema.inputObjectTypes.prisma.length).toBeGreaterThan(10)
  })

  it("knows V8's real limit", async () => {
    const { V8_MAX_STRING_LENGTH } = await import(SCRIPT)
    const { constants } = await import("node:buffer")
    expect(V8_MAX_STRING_LENGTH).toBe(constants.MAX_STRING_LENGTH)
  })

  it("shows why a tenant table keeps no relation: each one is repeated in the types of all the others", () => {
    const plain = [20, 40].map((tables) => lengthOf(schemaOf(tables, false)).length)
    const related = [20, 40].map((tables) => lengthOf(schemaOf(tables, true)).length)
    // Twice the tables: twice the text without relations, clearly more than twice with them.
    expect(plain[1] / plain[0]).toBeLessThan(2.05)
    expect(related[1] / related[0]).toBeGreaterThan(2.3)
  })

  it("prints the number, and stops only when asked to and less than the share is left", () => {
    const schema = schemaOf(2, true)
    const said = run(schema)
    expect(said).toMatchObject({ status: 0 })
    expect(said.out).toMatch(/^measure-prisma-dmmf: 3 models, [\d ]+ of 536 870 888 characters, [\d ]+ left \(\d+\.\d %\)\n$/)
    expect(run(schema, "--min-free", "10").status).toBe(0)
    const stopped = run(schema, "--min-free", "99.999")
    expect(stopped.status).toBe(1)
    expect(stopped.out).toMatch(/::error::measure-prisma-dmmf: less than 99\.999 % of the longest string is left/)
  })

  it("warns about a Prisma it cannot ask, and never stops a run that only reports", () => {
    const other = path.join(scratch, "other-prisma")
    mkdirSync(other)
    const unknown = run(schemaOf(1, true), "--prisma-dir", other, "--min-free", "10")
    expect(unknown.status).toBe(0)
    expect(unknown.out).toMatch(/^::warning::measure-prisma-dmmf: .*laid out differently\. The headroom was not measured\.\n$/)

    const broken = `${HEAD}\nmodel Broken {\n  id Nothing @id\n}\n`
    expect(run(broken).status).toBe(0)
    expect(run(broken).out).toMatch(/::warning::/)
    expect(run(broken, "--min-free", "10").status).toBe(1)
    expect(run(broken, "--min-free", "ten").status).toBe(1)
  })

  it("is a gate on every pull request and a number in every release", () => {
    const pr = readFileSync(path.join(ROOT, ".github/workflows/pr-checks.yml"), "utf8")
    const unit = pr.slice(pr.indexOf("\n  static-checks-unit:\n"), pr.indexOf("\n  static-checks:\n"))
    const step = unit.match(/^ {6}- name: Prisma schema headroom \(BLOCKING\)\n(?: {8}.*\n)+/m)?.[0] ?? ""
    expect(step).toContain("        run: node scripts/ci/measure-prisma-dmmf.mjs --min-free 10\n")
    // Not behind the client cache, and never advisory.
    expect(step).not.toMatch(/^ {8}(?:if|continue-on-error):/m)

    const release = readFileSync(path.join(ROOT, ".github/workflows/deploy.yml"), "utf8").split("\n")
    const generates = release.flatMap((line, index) => (/^\s*npx prisma generate\s*$/.test(line) ? [index] : []))
    // The three database parts, the unit half and the build.
    expect(generates).toHaveLength(5)
    for (const index of generates) {
      expect(release[index - 2].trim()).toBe("test ! -f scripts/ci/measure-prisma-dmmf.mjs || node scripts/ci/measure-prisma-dmmf.mjs")
    }
  })
})
