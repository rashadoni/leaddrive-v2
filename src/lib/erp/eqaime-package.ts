/**
 * «Выгрузка накладных» — «Qaimənin çıxarılması» (ERP card 036; rules E-10, E-11, E-11a): posted sales as a package of XML files a person loads on the
 * tax portal themself. The shape of the files is put together from what others generate for the portal; it is not checked against the
 * portal's own sample, and the screen says so. Pure: the store finds the sales, this file says which of them may go and writes them.
 */
import { fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import { SUPPLIED_UNITS, type VatRate } from "@/lib/erp/nomenclature"

export interface PackageLine { itemId: string; name: string; /** «ƏDV kodu». */ code: string; unit: string; quantity: string; vatRate: VatRate; vat: string; total: string }
export interface PackageSale { id: string; number: string; date: string; ourVoen: string; counterpartyId: string; counterpartyName: string; theirVoen: string; note: string; lines: readonly PackageLine[] }

/** What keeps a sale from the package: no VÖEN of ours or of the buyer, no code of the tax directory or no unit of an item. */
export type PackageGap =
  | { kind: "ourVoen" }
  | { kind: "voen"; id: string; name: string }
  | { kind: "code" | "unit"; id: string; name: string }
const VOEN = /^\d{10}$/
/** `units` — the units of the tax authority's classification the organization keeps: those with a code. */
export function packageGaps(sale: PackageSale, units: ReadonlySet<string>): PackageGap[] {
  const items = [...new Map(sale.lines.map((line) => [line.itemId, line])).values()]
  return [
    ...(VOEN.test(sale.ourVoen) ? [] : [{ kind: "ourVoen" } as const]),
    ...(VOEN.test(sale.theirVoen) ? [] : [{ kind: "voen", id: sale.counterpartyId, name: sale.counterpartyName } as const]),
    ...items.filter((line) => !line.code.trim()).map((line) => ({ kind: "code", id: line.itemId, name: line.name }) as const),
    ...items.filter((line) => !units.has(line.unit.trim())).map((line) => ({ kind: "unit", id: line.itemId, name: line.name }) as const),
  ]
}
export const codedUnits = (own: readonly { name: string; code: string }[]): Set<string> => new Set([...SUPPLIED_UNITS, ...own].filter((unit) => unit.code.trim() && unit.name.trim()).map((unit) => unit.name.trim()))

const FOUR = 4
const units = (text: string, scale: number) => toUnits(text, scale)
const escape = (text: string) => text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;")
const cells = (values: readonly string[], indent: string) => values.map((value, index) => `${indent}<c${index + 1}>${escape(value)}</c${index + 1}>`).join("\n")

/** One «QAIME_1»: the sums of the lines with four decimals, the totals with two. */
export function qaimeXml(sale: PackageSale): string {
  const zero = "0.0000"
  const total = { net: 0n, taxed: 0n, none: 0n, zero: 0n, vat: 0n, all: 0n }
  const rows = sale.lines.map((line, index) => {
    const all = units(line.total, FOUR), vat = units(line.vat, FOUR), net = all - vat
    const quantity = units(line.quantity, SCALE.quantity)
    // The price without VAT of one: the sum over the quantity, to the fourth decimal.
    const price = quantity > 0n ? (net * 1000n * 2n + quantity) / (quantity * 2n) : 0n
    total.net += net; total.vat += vat; total.all += all
    if (line.vatRate === "18") total.taxed += net
    else if (line.vatRate === "0") total.zero += net
    else total.none += net
    const at = (rate: VatRate) => (line.vatRate === rate ? fromUnits(net, FOUR) : zero)
    const values = [line.code.trim(), line.name, line.unit.trim(), fromUnits(quantity, SCALE.quantity), fromUnits(price, FOUR), fromUnits(net, FOUR), "0", zero, fromUnits(net, FOUR), at("18"), at("none"), zero, at("0"), fromUnits(vat, FOUR), zero, fromUnits(all, FOUR), "0"]
    return `      <row no="${index}">\n${cells(values, "        ")}\n        <productId>0</productId>\n      </row>`
  })
  const two = (sum: bigint) => { const half = sum < 0n ? -50n : 50n; return fromUnits((sum + half) / 100n, SCALE.money) }
  const totals = [two(total.net), "0.00", two(total.net), two(total.taxed), two(total.none), "0.00", two(total.zero), two(total.vat), two(total.all), "0"]
  return `<?xml version="1.0" encoding="UTF-8"?>
<root version="304" kod="QAIME_1" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="QAIME_1.xsd">
  <qaimeKime>${escape(sale.theirVoen)}</qaimeKime>
  <qaimeKimden>${escape(sale.ourVoen)}</qaimeKimden>
  <ds></ds>
  <dn></dn>
  <des>${escape(sale.note)}</des>
  <des2></des2>
  <ma></ma>
  <mk></mk>
  <product>
    <qaimeTable>
${rows.join("\n")}
    </qaimeTable>
    <qaimeYekunTable>
      <row>
${cells(totals, "        ")}
      </row>
    </qaimeYekunTable>
  </product>
</root>
`
}
/** `vhf-inf/vhf.mf` first, then a file of each sale. */
export function packageFiles(sales: readonly PackageSale[]): { path: string; text: string }[] {
  return [{ path: "vhf-inf/vhf.mf", text: "VHF-Manifest-Version: 1.0\n" }, ...sales.map((sale, index) => ({ path: `qaime_${index + 1}_${sale.theirVoen}.xml`, text: qaimeXml(sale) }))]
}
export const PACKAGE_LIMIT = 200
