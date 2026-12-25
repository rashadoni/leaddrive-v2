import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { readPaymentBasis, readPaymentPlace, readPlaces } from "@/lib/erp/payments-store"
import { readInvoiceBasis } from "@/lib/erp/crm-invoice-store"
import { invoicesOpen } from "@/lib/erp/sale-invoice-store"
import { startOfLine } from "@/lib/erp/statement-store"
import { rightsOf } from "@/lib/erp/warehouse-rights"

/** What the form of a payment needs (ERP card 032): the clock, our organizations and accounts, the articles, the accounts the rules put; `invoice` — «Создать на основании» (card 034); `line` — a line of the bank's statement (card 034a). */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  const query = req.nextUrl.searchParams
  const invoice = query.get("invoice")?.slice(0, 64) ?? ""
  const based = invoice ? await readPaymentBasis(auth.orgId, invoice) : null
  // «Создать на основании» of a CRM invoice (card 036, rules CH-04, CH-08): what is left of it, or a payment the CRM has already.
  const crmInvoice = query.get("crmInvoice")?.slice(0, 64) ?? ""
  if (crmInvoice && !(await invoicesOpen(auth))) return refuse("INVOICES_CLOSED", 403)
  const crm = crmInvoice ? await readInvoiceBasis(auth.orgId, crmInvoice, query.get("crmPayment")?.slice(0, 64) || undefined) : null
  const asked = query.get("line")?.slice(0, 64) ?? ""
  const line = asked ? await startOfLine(auth.orgId, asked) : null
  const legalEntityId = based?.legalEntityId ?? line?.legalEntityId ?? crm?.legalEntityId ?? query.get("organization")?.slice(0, 64) ?? "", day = query.get("day") ?? undefined
  if (day && !/^\d{4}-\d{2}-\d{2}$/.test(day)) return refuse("INVALID", 400)
  const place = await readPaymentPlace(auth.orgId, legalEntityId, day)
  const entity = legalEntityId || (place.legalEntities.length === 1 ? place.legalEntities[0].id : "")
  return ok({ ...place, based, line, crm, places: entity ? await readPlaces(auth.orgId, entity) : {}, mayWrite: rightsOf(auth).money })
}))
