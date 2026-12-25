import { describe, expect, it } from "vitest"
import { HOW, compare, crossingsOf, currentCrossings, fileLine, readList, resolver, tableLine } from "../../scripts/ci/module-boundaries.mjs"

const known = new Set([
  "src/lib/mtm/leave-year.ts", "src/lib/erp/documents.ts", "src/lib/deals/deal-copy.ts", "src/lib/sign-docs/store.ts",
  "src/components/contracts/field-problem.tsx", "src/components/contracts/contract-letter-dialog.tsx",
])
const seen = (file: string, source: string) => crossingsOf(file, source, resolver(known))

describe("the edge between product lines", () => {
  it("has no tie that is not on the list, and the list names none that is gone", () => {
    const { added, gone } = compare(currentCrossings(), readList())
    expect(added, HOW).toEqual([])
    expect(gone, "shorten the list: node scripts/ci/module-boundaries.mjs --update").toEqual([])
  })

  it("sees an import across the edge, in either direction and however it is written", () => {
    expect(seen("src/lib/mtm/new.ts", 'import { a } from "@/lib/deals/deal-copy"')).toEqual(["crm"])
    expect(seen("src/lib/mtm/new.ts", 'import {\n  a,\n  type B,\n} from "../deals/deal-copy"')).toEqual(["crm"])
    expect(seen("src/lib/deals/new.ts", 'const m = await import("@/lib/erp/documents")')).toEqual(["books"])
    expect(seen("src/lib/erp/new.ts", 'export { a } from "@/lib/mtm/leave-year"')).toEqual(["people"])
    expect(seen("src/lib/notifications.ts", 'import { a } from "@/lib/mtm/leave-year"')).toEqual(["people"])
  })

  it("sees a table read across the edge", () => {
    expect(seen("src/lib/mtm/new.ts", "await tx.deal.findMany({})")).toEqual(["crm"])
    expect(seen("src/app/api/v1/invoices/route.ts", "await prisma.erpDocument.updateMany({})")).toEqual(["books"])
    expect(seen("src/lib/inbox/new.ts", "await prisma\n  .mtmAgent\n  .findFirst({})")).toEqual(["people"])
  })

  it("lets both sides use what is common, their own, and types", () => {
    expect(seen("src/lib/mtm/new.ts", 'import { a } from "@/lib/sign-docs/store"\nimport { b } from "@/components/contracts/field-problem"\nawait tx.user.findMany({})')).toEqual([])
    expect(seen("src/lib/erp/new.ts", "await tx.company.create({}); await tx.product.update({}); await tx.erpDocument.findMany({})")).toEqual([])
    expect(seen("src/lib/mtm/new.ts", 'import type { A } from "@/lib/deals/deal-copy"')).toEqual([])
    // Between two parts of the CRM there is no edge.
    expect(seen("src/lib/deals/new.ts", 'import { a } from "@/components/contracts/contract-letter-dialog"\nawait prisma.contract.findMany({})')).toEqual([])
  })

  it("knows the lines by path and by table", () => {
    expect(["src/app/(dashboard)/mtm/attendance/page.tsx", "src/app/kabinet/[slug]/page.tsx", "src/lib/workforce/calendar.ts", "src/app/api/v2/mtm/mobile/sync/routes/route.ts"].map(fileLine)).toEqual(Array(4).fill("people"))
    expect(["src/app/api/v1/accounting/entries/route.ts", "src/components/pos/till.tsx", "src/lib/procurement/suppliers.ts"].map(fileLine)).toEqual(Array(3).fill("books"))
    expect(["mtmAgent", "workforceShift", "erpContract", "whBalance", "accEntry", "posSale", "invoice", "company", "account"].map(tableLine))
      .toEqual(["people", "people", "books", "books", "books", "books", "crm", "common", "common"])
  })
})
