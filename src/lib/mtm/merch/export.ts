import { locales, defaultLocale, type Locale } from "@/i18n/routing"
import type { MerchBoard } from "@/lib/mtm/merch/office"
import type { MerchPart } from "@/lib/mtm/merch/model"

type Messages = { [key: string]: string | Messages }

/** The Excel file of one part, in the reader's language and by the company's clock: the whole list, not the page shown. */
export async function merchSheet(board: MerchBoard, part: MerchPart, lang: string, timezone: string, protect: (value: unknown) => unknown) {
  const locale: Locale = (locales as readonly string[]).includes(lang) ? lang as Locale : defaultLocale
  const words = ((await import(`../../../../messages/${locale}.json`)).default as Messages).mtmMerch as Messages
  const t = (key: string) => key.split(".").reduce<string | Messages | undefined>((node, step) => (typeof node === "object" ? node[step] : undefined), words) as string ?? key
  const day = new Intl.DateTimeFormat("en-GB", { timeZone: timezone, day: "2-digit", month: "2-digit", year: "numeric" })
  const at = (iso: string) => day.format(new Date(iso)).replace(/\//g, ".")
  const store = [t("col.store"), t("col.address")]
  const seen = [t("col.agent"), t("col.checked")]
  if (part === "stock") {
    return {
      name: t("tabs.stock"),
      headers: [...store, t("col.brand"), t("col.product"), t("col.quantity"), t("col.previous"), ...seen],
      // One row per product of a pharmacy: such a sheet can be filtered and summed.
      rows: board.stock.flatMap((row) => board.products.flatMap((product) => {
        const cell = row.cells[product.id]
        return cell ? [[row.customerName, row.address ?? "", product.brand, product.name, cell.quantity, cell.previous ?? "", row.agentName, at(cell.at)].map(protect)] : []
      })),
    }
  }
  if (part === "stands") {
    return {
      name: t("tabs.stands"),
      headers: [...store, t("col.stand"), t("col.given"), t("col.state"), ...seen],
      rows: board.stands.map((stand) => [stand.customerName, stand.address ?? "", stand.name, stand.givenOn.split("-").reverse().join("."),
        t(`stand.${stand.check?.state ?? "NONE"}`), stand.check?.agentName ?? "", stand.check ? at(stand.check.at) : ""].map(protect)),
    }
  }
  return {
    name: t("tabs.vinyl"),
    headers: [...store, t("col.vinyls"), t("col.condition"), t("col.comment"), ...seen],
    rows: board.vinyls.map((row) => [row.customerName, row.address ?? "", row.quantity, row.condition ? t(`vinyl.${row.condition}`) : "", row.comment ?? "", row.agentName, at(row.at)].map(protect)),
  }
}
