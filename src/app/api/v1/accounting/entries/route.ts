import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { readJournal } from "@/lib/erp/journal-store"
import { reportWords } from "@/lib/erp/report-http"
import { isDay } from "@/lib/erp/stock-reports"

const SEARCH = 100

/** «Журнал проводок» (ERP card 028, rule D-7.11): the entries of all the documents, the newest day first; `search` — «Найти…», `to` — the day to go on from. */
export const GET = withRlsAuth("accounting", "read", (req, { orgId }) => answer(async () => {
  const query = new URL(req.url).searchParams
  const to = query.get("to") || undefined
  if (to && !isDay(to)) return refuse("REPORT_PERIOD", 400)
  return ok(await readJournal(orgId, { search: (query.get("search") ?? "").slice(0, SEARCH), to, words: (await reportWords(req)).ledger }))
}))
