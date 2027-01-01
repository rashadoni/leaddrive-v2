/**
 * Which tests a pull request needs (scripts/ci/related-tests.mjs). A test left out by mistake is found only before the
 * deploy, so what is held here is that nothing a test reaches can be missed, and that doubt means the full set.
 */
import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { readGraph, unrelatedTests } from "../../scripts/ci/related-tests.mjs"

const REPO: Record<string, string> = {
  "src/lib/prisma.ts": "export const prisma = {}",
  "src/lib/debt.ts": 'import { prisma } from "@/lib/prisma"\nimport type { Row } from "@/lib/rows"',
  "src/lib/rows.ts": "export type Row = string",
  "src/app/api/v1/debt/route.ts": 'import { debt } from "@/lib/debt"',
  "src/components/card.tsx": "export const Card = () => null",
  "messages/az.json": "{}",
  "docs/note.md": "",
  "src/__tests__/debt-postgres.test.ts": 'const route = () => import("@/app/api/v1/debt/route")',
  "src/__tests__/card-ui.test.tsx": 'import { Card } from "../components/card"',
  "src/__tests__/words.test.ts": 'import { readFileSync } from "node:fs"\nreadFileSync(`messages/${locale}.json`)',
  "src/__tests__/every-route.test.ts": 'import { readdirSync } from "node:fs"\nreaddirSync(join(process.cwd(), "src/app"))',
  "src/__tests__/erp-one.test.ts": 'import { Card } from "@/components/card"',
  "src/__tests__/erp-two-postgres.test.ts": 'import { debt } from "@/lib/debt"',
}
const ask = (changed: string[], more = {}) => unrelatedTests({ changed, files: Object.keys(REPO), read: (file: string) => REPO[file] ?? "", ...more })
const runs = (changed: string[], more = {}) => {
  const { skip } = ask(changed, more)
  return Object.keys(REPO).filter((file) => file.includes(".test.") && !skip.includes(file)).map((file) => file.slice("src/__tests__/".length))
}

describe("the tests a change needs", () => {
  it("are those that reach it, however far", () => {
    expect(runs(["src/lib/prisma.ts"])).toEqual(["debt-postgres.test.ts", "erp-two-postgres.test.ts"])
    expect(runs(["src/components/card.tsx"])).toEqual(["card-ui.test.tsx", "erp-one.test.ts"])
    expect(runs(["docs/note.md"])).toEqual([])
  })

  it("include a test that reads the repository itself, by a file, a folder or a name it puts together", () => {
    expect(runs(["messages/az.json"])).toEqual(["words.test.ts"])
    expect(runs(["src/app/api/v1/debt/route.ts"])).toContain("every-route.test.ts")
    expect(runs(["src/app/new/page.tsx"])).toEqual(["every-route.test.ts"])
  })

  it("include the ones that used a file this change deletes", () => {
    const { "src/lib/debt.ts": _gone, ...left } = REPO
    const { skip } = unrelatedTests({ changed: ["src/lib/debt.ts"], files: Object.keys(left), read: (file: string) => left[file as keyof typeof left] ?? "" })
    expect(skip).not.toContain("src/__tests__/debt-postgres.test.ts")
  })

  it("are all of them when the change cannot be judged, and when a person asks", () => {
    for (const file of ["prisma/schema.prisma", "package-lock.json", "vitest.config.ts", "test-baseline.json", ".github/workflows/pr-checks.yml", "scripts/ci/related-tests.mjs", "src/__tests__/helpers/erp-books.ts"]) {
      expect(ask(["docs/note.md", file]), file).toMatchObject({ full: file, skip: [] })
    }
    expect(ask([]).skip).toEqual([])
    expect(ask(["docs/note.md"], { labels: ["full-checks"] }).skip).toEqual([])
  })

  it("keep the ERP plan's report whole on its own branches", () => {
    expect(ask(["src/components/card.tsx"])).toMatchObject({ erp: "partial" })
    expect(ask(["src/components/card.tsx"], { branch: "erp/050" })).toMatchObject({ erp: "full" })
    expect(runs(["scripts/erp/progress.json"])).toEqual(["erp-one.test.ts", "erp-two-postgres.test.ts"])
  })
})

describe("on this repository", () => {
  const files = execFileSync("git", ["ls-files"], { encoding: "utf8", maxBuffer: 1 << 26 }).split("\n").filter(Boolean)
  const graph = readGraph(files, (file: string) => readFileSync(join(process.cwd(), file), "utf8"))

  it("a gate on real Postgres reaches the client, the tenant rules and the route it calls", () => {
    const { files: reached } = graph.reach("src/__tests__/finance-bill-payment-postgres.test.ts")
    for (const file of ["src/lib/prisma.ts", "src/lib/finance/bill-payment.ts"]) expect(reached).toContain(file)
  })

  it("every part of static-checks asks before its first test, and the deploy never does", () => {
    const text = readFileSync(".github/workflows/pr-checks.yml", "utf8")
    const jobs = text.split(/^(?= {2}[\w-]+:\n)/m).filter((job) => /^ {2}static-checks-/.test(job))
    expect(jobs).toHaveLength(4)
    for (const job of jobs) {
      const at = job.indexOf("run: node scripts/ci/related-tests.mjs")
      const first = job.search(/run: (npx vitest|node scripts\/check-test-baseline)/)
      expect(at).toBeGreaterThan(-1)
      expect(at).toBeLessThan(first)
    }
    const deploy = readFileSync(".github/workflows/deploy.yml", "utf8")
    expect(deploy).not.toContain("related-tests")
    expect(deploy).not.toContain("VITEST_SKIP_FILE")
  })
})
