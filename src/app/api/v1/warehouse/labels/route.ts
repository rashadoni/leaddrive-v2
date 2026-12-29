import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { giveOwnCodes, readLabels } from "@/lib/erp/barcodes-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { LABEL_PAPERS, LABELS_AT_ONCE } from "@/lib/erp/labels"
import { labelsPdf } from "@/lib/erp/labels-pdf"
import { rightsOf } from "@/lib/erp/warehouse-rights"
import { pdfResponseHeaders } from "@/lib/pdf/response-headers"

const ITEMS = 300
const asked = z.object({
  paper: z.enum(LABEL_PAPERS), name: z.boolean(), price: z.boolean(),
  items: z.array(z.object({ itemId: z.string().min(1).max(64), count: z.number().int().min(1).max(LABELS_AT_ONCE) }).strict()).min(1).max(ITEMS),
}).strict()

/** What to print labels for: the goods of a document, or items by name (ERP card 047e, rule B-616). */
export const GET = withRlsAuth("warehouse", "read", (req, auth) => answer(async () => {
  const query = req.nextUrl.searchParams, documentId = query.get("document") || undefined
  const itemIds = (query.get("items") ?? "").split(",").filter(Boolean).slice(0, ITEMS), may = rightsOf(auth)
  return ok({ rows: documentId || itemIds.length ? await readLabels(auth.orgId, { documentId, itemIds }, may.salePrices) : [], prices: may.salePrices, mayPrint: may.stock })
}))

/** The labels as a PDF: a page for each on a tape, a sheet of twenty-four on A4. An item without a code gets the company's own. */
export const POST = withRlsAuth("warehouse", "write", (req, auth) => answer(async () => {
  const may = rightsOf(auth)
  if (!may.stock) return refuse("FORBIDDEN", 403)
  const body = asked.safeParse(await req.json().catch(() => null))
  if (!body.success) return refuse("INVALID", 400)
  const { items, ...how } = body.data
  if (items.reduce((sum, one) => sum + one.count, 0) > LABELS_AT_ONCE) return refuse("LABELS_TOO_MANY", 400, { most: LABELS_AT_ONCE })
  const rows = await readLabels(auth.orgId, { itemIds: items.map((one) => one.itemId) }, may.salePrices)
  if (rows.length !== items.length) return refuse("ITEM_NOT_FOUND", 404)
  const without = rows.filter((row) => !row.code).map((row) => row.itemId)
  const own = without.length ? await giveOwnCodes(auth.orgId, without) : new Map<string, string>()
  const printed = rows.map((row, index) => ({ ...row, code: row.code ?? own.get(row.itemId) ?? "", count: items[index].count }))
  return new Response(Buffer.from(labelsPdf(printed, how)), { headers: pdfResponseHeaders("labels.pdf", false) })
}))
