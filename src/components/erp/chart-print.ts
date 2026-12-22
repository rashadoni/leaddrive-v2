import type { ChartAccount } from "@/lib/erp/chart"

const escape = (text: string) => text.replace(/[&<>"]/g, (sign) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[sign]!)

export interface PrintWords { title: string; code: string; name: string; currency: string; quantity: string; offBalance: string; kind: string; subkonto: string }

/** «Печать»: the simple list of the chart, every account in the order of codes. */
export function chartListHtml(accounts: readonly ChartAccount[], words: PrintWords, kindOf: (kind: string) => string, subkontoName: (kind: string, turnover: boolean) => string): string {
  const cell = (text: string) => `<td>${escape(text)}</td>`
  const head = [words.code, words.name, words.currency, words.quantity, words.offBalance, words.kind, ...[1, 2, 3].map((n) => `${words.subkonto} ${n}`)]
  const rows = accounts.map((account) => `<tr>${[
    account.code, account.name, account.currency ? "+" : "", account.quantity ? "+" : "", account.offBalance ? "+" : "", kindOf(account.kind),
    ...[0, 1, 2].map((n) => (account.subkonto[n] ? subkontoName(account.subkonto[n].kind, account.subkonto[n].turnover) : "")),
  ].map(cell).join("")}</tr>`)
  return `<style>body{font:11px/1.35 Arial,sans-serif;margin:16px}h1{font-size:16px;margin:0 0 10px}table{border-collapse:collapse;width:100%}th,td{border:1px solid #999;padding:2px 5px;text-align:left;vertical-align:top}thead{display:table-header-group}tr{break-inside:avoid}</style>
<h1>${escape(words.title)}</h1><table><thead><tr>${head.map((text) => `<th>${escape(text)}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table>`
}

/** Opens the list in a window of its own and asks the browser to print it; false — the browser blocked the window. */
export function printHtml(title: string, html: string): boolean {
  const page = window.open("", "_blank")
  if (!page) return false
  page.document.title = title
  page.document.body.innerHTML = html
  page.focus()
  page.print()
  return true
}
