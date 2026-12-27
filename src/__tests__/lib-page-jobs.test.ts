/**
 * «Da Vinci на странице» (owner 2026-12-21): the jobs the header's button offers on a page. A job is the address of
 * a screen that already does it — so every job here must lead to a page that exists, be named in three languages,
 * and be answered by the screen it leads to.
 */
import { existsSync, readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import az from "../../messages/az.json"
import en from "../../messages/en.json"
import ru from "../../messages/ru.json"
import { PAGE_JOBS, PAGE_JOB_IDS, PAGE_QUESTIONS, pageJobIds, pageQuestion } from "@/lib/ai/page-jobs"
import { NEW_FEATURES } from "@/lib/new-features"

const messages = { az, ru, en } as unknown as Record<string, { pageJobs: { jobs: Record<string, { title: string; text: string }>; questions: Record<string, string> } }>

/** The file of the page an address opens: its own, or the record page its last word is an id of («…/templates/new»). */
function pageFile(href: string): string {
  const path = href.split("?")[0]
  const own = `src/app/(dashboard)${path}/page.tsx`
  return existsSync(own) ? own : `src/app/(dashboard)${path.slice(0, path.lastIndexOf("/"))}/[id]/page.tsx`
}

/** The screen that answers `?job=<id>`: the component that opens the job's own window. */
const ANSWERED_BY: Record<string, string> = {
  "bill-file": "src/components/finance/pay/pay-board.tsx",
  "bank-statement": "src/components/finance/bank-dashboard.tsx",
  "requisites-file": "src/components/contracts/our-requisites-form.tsx",
  "price-list": "src/components/inbox-learning/ai-training-screen.tsx",
}

describe("Da Vinci's jobs on a page", () => {
  it("every job leads to a page that exists and is named in three languages", () => {
    for (const id of PAGE_JOB_IDS) {
      const job = PAGE_JOBS[id]
      expect(job.id).toBe(id)
      expect(existsSync(pageFile(job.href)), `${id} → ${pageFile(job.href)}`).toBe(true)
      for (const locale of ["az", "ru", "en"]) {
        const words = messages[locale].pageJobs.jobs[id]
        expect(words?.title, `${locale} ${id} title`).toBeTruthy()
        expect(words?.text, `${locale} ${id} text`).toBeTruthy()
      }
      if (job.feature) expect(NEW_FEATURES[job.feature]).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    }
  })

  it("a job asked for through the address is answered by the screen it names", () => {
    for (const id of PAGE_JOB_IDS) {
      const job = PAGE_JOBS[id]
      const asked = new URLSearchParams(job.href.split("?")[1] ?? "").get("job")
      if (asked === null) {
        // the Word template import has its own word in the address, older than this button
        expect(job.href).toBe("/contracts/templates/new?from=word")
        continue
      }
      expect(asked).toBe(id)
      // by the hook, or — in a form that is a page here and a sheet there — by its component on the page alone
      expect(readFileSync(ANSWERED_BY[id], "utf8"), `${id} is opened by ${ANSWERED_BY[id]}`).toMatch(new RegExp(`usePageJob\\("${id}"|<PageJob id="${id}"`))
    }
  })

  it("every question is said in three languages", () => {
    for (const question of PAGE_QUESTIONS) {
      for (const locale of ["az", "ru", "en"]) expect(messages[locale].pageJobs.questions[question], `${locale} ${question}`).toBeTruthy()
    }
  })

  it("a page is offered the jobs of its own section, its own first", () => {
    expect(pageJobIds("/finance")).toEqual(["bill-file", "bank-statement"])
    expect(pageJobIds("/finance", "payables")).toEqual(["bill-file", "bank-statement"])
    expect(pageJobIds("/finance", "bank")).toEqual(["bank-statement", "bill-file"])
    expect(pageJobIds("/contracts")).toEqual(["template-word", "requisites-file"])
    expect(pageJobIds("/contracts/templates/new")).toEqual(["template-word", "requisites-file"])
    expect(pageJobIds("/contracts/requisites")).toEqual(["requisites-file", "template-word"])
    expect(pageJobIds("/inbox/ai-agent")).toEqual(["price-list"])
    expect(pageJobIds("/deals")).toEqual([])
    // «/financeish» is not «/finance»
    expect(pageJobIds("/finances")).toEqual([])
  })

  it("the question is the page's own, when the organization has the module that answers it", () => {
    const all = () => true
    expect(pageQuestion("/deals", all)).toBe("stuckDeals")
    expect(pageQuestion("/deals/d-1", all)).toBe("stuckDeals")
    expect(pageQuestion("/leads", all)).toBe("leadSources")
    expect(pageQuestion("/quotes/q-1", all)).toBe("silentQuotes")
    expect(pageQuestion("/companies", all)).toBe("newContacts")
    expect(pageQuestion("/boards/b-1", all)).toBe("overdueTasks")
    expect(pageQuestion("/tickets", all)).toBe("openTickets")
    expect(pageQuestion("/finance", all)).toBe("overdueInvoices")
    expect(pageQuestion("/settings/users", all)).toBe("weekDeals")
    // without «Sales» nothing is asked about deals — neither on their page nor anywhere else
    const noSales = (module: string) => module !== "sales"
    expect(pageQuestion("/deals", noSales)).toBe("overdueTasks")
    expect(pageQuestion("/settings/users", noSales)).toBe("overdueTasks")
    expect(pageQuestion("/finance", (module) => module !== "finance")).toBe("weekDeals")
  })
})
