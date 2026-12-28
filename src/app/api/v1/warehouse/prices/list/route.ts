import { withRlsAuth } from "@/lib/with-rls"
import { answer, refuse } from "@/lib/erp/http"
import { listLegalEntities } from "@/lib/erp/legal-entity-store"
import { priceListPdf, type PriceListLanguage } from "@/lib/erp/price-list-pdf"
import { priceRights } from "@/lib/erp/prices-http"
import { printedPrices } from "@/lib/erp/prices-store"
import { pdfResponseHeaders } from "@/lib/pdf/response-headers"

const LANGUAGES: readonly string[] = ["az", "ru", "en"]

/** «Прайс-лист, PDF» (ERP card 047g, rule B-638): the prices of one kind today, for a customer to be given. */
export const GET = withRlsAuth("warehouse", "read", (req, auth) => answer(async () => {
  priceRights(auth)
  const query = req.nextUrl.searchParams, language = query.get("lang") ?? "az"
  if (!LANGUAGES.includes(language)) return refuse("INVALID", 400)
  const [list, entities] = await Promise.all([printedPrices(auth.orgId, query.get("kind") || undefined), listLegalEntities(auth.orgId)])
  if (!list.rows.length) return refuse("PRICES_NONE", 409)
  // Two organizations have one list of goods: the sheet names neither.
  return new Response(Buffer.from(priceListPdf({ ...list, organization: entities.length === 1 ? entities[0].name : "" }, language as PriceListLanguage)), { headers: pdfResponseHeaders("price-list.pdf", false) })
}))
