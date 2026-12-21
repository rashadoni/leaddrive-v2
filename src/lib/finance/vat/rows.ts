import type { VatLines } from "@/lib/finance/vat-declaration"

/** The form's lines as they are typed into it: number, what it is, the sum. */
export function declarationRows(lines: VatLines): [group: string, rows: [line: string, key: string, value: number][]][] {
  const l = lines
  const parts = (["301.1.1.7", "301.1.1.8", "301.1.2.6", "301.1.2.7"] as const).flatMap((no): [string, string, number][] =>
    l[no].supplied || l[no].received ? [[no, `${no.replaceAll(".", "_")}_supplied`, l[no].supplied], [no, `${no.replaceAll(".", "_")}_received`, l[no].received]] : [])
  return [
    ["sales", [...parts, ["301", "301_supplied", l["301"].supplied], ["301", "301_received", l["301"].received], ["301", "301_vat", l["301"].vat]]],
    ["debt", [["307.1", "307_before", l["307.1"].before], ["307.1", "307_arisen", l["307.1"].arisen], ["307.1", "307_settled", l["307.1"].settled], ["307.1", "307_after", l["307.1"].after]]],
    ["offset", [["308", "308_paid", l["308"].paid], ["308", "308_vat", l["308"].vat]]],
    ["result", [
      ...(l["319.1"].vat ? [["319.1", "319_turnover", l["319.1"].turnover], ["319.1", "319_vat", l["319.1"].vat]] as [string, string, number][] : []),
      ...(l["324"].vat ? [["324", "324_vat", l["324"].vat]] as [string, string, number][] : []),
      l["327"].vat ? ["327", "327_vat", l["327"].vat] : ["326", "326_vat", l["326"].vat],
    ]],
  ]
}
