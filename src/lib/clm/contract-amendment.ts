/**
 * An amendment to a signed contract — «Дополнительное соглашение» (owner 2026-12-02, mock «Договор после
 * подписи», screen «Доп. соглашение», «Давай»). The third document of the chain beside the price protocol and
 * the acceptance act: both sides sign it, and the contract's signed text is never rewritten.
 *
 * It changes one, two or all three of these (owner 2026-12-20, «сделай» on «соглашение с несколькими изменениями
 * сразу»; until then one amendment changed exactly one thing):
 *   lines — protocol lines from a day: quantity, price, a line added or removed. Once signed, the CRM makes the
 *           next price protocol from that day with the new lines (contract-amendment-server.ts), so the monthly
 *           invoice, the invoice from the contract and the price check read the new prices from that day;
 *   term  — the contract's last day;
 *   text  — a clause, in the words the parties sign.
 *
 * Pure: what changed, whether the amendment is complete, and its words in az / ru / en. The texts are a sample a
 * person reads before sending — not a lawyer's wording.
 */
import { discountedTotals, docDate, moneyText, quantityText, type DocLang } from "@/lib/clm/contract-documents"
import { LINE_SECTIONS, hasSections, sectionOf, type LineSection, type SectionDiscounts } from "@/lib/clm/payment-schedule"

export const CHANGE_KINDS = ["lines", "term", "text"] as const
export type ChangeKind = (typeof CHANGE_KINDS)[number]
export const MAX_CLAUSE_CHARS = 4000

/**
 * What an amendment changes is stored in `changeKind` as its kinds in this order, joined by a comma — «lines»,
 * «term,text», «lines,term,text». One spelling per set, so the DB CHECK lists them all (CHANGE_KIND_VALUES).
 */
export function changeKindValue(kinds: readonly ChangeKind[]): string {
  const picked = CHANGE_KINDS.filter((k) => kinds.includes(k))
  return picked.length > 0 ? picked.join(",") : "text"
}

/** Every spelling `changeKindValue` gives — the DB CHECK and the routes accept these and nothing else. */
export const CHANGE_KIND_VALUES: readonly string[] = (() => {
  const out: string[] = []
  for (let mask = 1; mask < 1 << CHANGE_KINDS.length; mask++) out.push(changeKindValue(CHANGE_KINDS.filter((_, i) => mask & (1 << i))))
  return out
})()

/** The kinds a stored `changeKind` names, in their order; nothing readable — a clause, as an amendment always was. */
export function changeKindsOf(value: string | readonly ChangeKind[] | null | undefined): ChangeKind[] {
  const parts: readonly string[] = typeof value === "string" ? value.split(",").map((p) => p.trim()) : value ?? []
  const kinds = CHANGE_KINDS.filter((k) => parts.includes(k))
  return kinds.length > 0 ? kinds : ["text"]
}

export interface AmendmentLineValue {
  productId?: string | null
  name: string
  unit: string | null
  quantity: number | null
  unitPrice: number
  section?: LineSection | null
}
export interface BaseLine extends AmendmentLineValue {
  id: string
}
export interface AmendmentLine extends AmendmentLineValue {
  baseLineId: string | null
}

export type LineChange =
  | { kind: "changed"; before: AmendmentLineValue; after: AmendmentLineValue }
  | { kind: "added"; after: AmendmentLineValue }
  | { kind: "removed"; before: AmendmentLineValue }

const same = (a: AmendmentLineValue, b: AmendmentLineValue) =>
  a.name.trim() === b.name.trim() &&
  (a.unit ?? "") === (b.unit ?? "") &&
  a.quantity === b.quantity &&
  Math.round(a.unitPrice * 10_000) === Math.round(b.unitPrice * 10_000) &&
  (a.section ?? null) === (b.section ?? null)

/**
 * What the amendment's lines change against the protocol: a line that points at a protocol line and differs
 * from it — changed; one that points nowhere — added; a protocol line nothing points at — removed. In the
 * amendment's order, the removed ones last.
 */
export function lineChanges(base: BaseLine[], next: AmendmentLine[]): LineChange[] {
  const byId = new Map(base.map((line) => [line.id, line]))
  const kept = new Set<string>()
  const out: LineChange[] = []
  for (const line of next) {
    const before = line.baseLineId ? byId.get(line.baseLineId) : undefined
    if (!before || kept.has(before.id)) {
      out.push({ kind: "added", after: line })
      continue
    }
    kept.add(before.id)
    if (!same(before, line)) out.push({ kind: "changed", before, after: line })
  }
  for (const line of base) if (!kept.has(line.id)) out.push({ kind: "removed", before: line })
  return out
}

/**
 * Whether the protocol — or the one an amendment of lines made it from, and so on back — has a payment schedule.
 * A protocol an amendment made carries no schedule of its own; its one-time part is still invoiced by the shares.
 */
export function scheduleInChain(protocols: Array<{ id: string; stages: number; madeFrom: string | null }>, startId: string): boolean {
  const byId = new Map(protocols.map((p) => [p.id, p]))
  const seen = new Set<string>()
  let protocol = byId.get(startId)
  while (protocol && !seen.has(protocol.id)) {
    if (protocol.stages > 0) return true
    seen.add(protocol.id)
    protocol = protocol.madeFrom ? byId.get(protocol.madeFrom) : undefined
  }
  return false
}

export type AmendmentProblem =
  | "NO_BASE_PROTOCOL"
  | "EFFECTIVE_REQUIRED"
  | "NO_CHANGE"
  | "END_DATE_REQUIRED"
  | "END_DATE_BEFORE_START"
  | "CLAUSE_REQUIRED"
  | "CLAUSE_TOO_LONG"

/**
 * What keeps the amendment from going for signature, or null. A draft is saved incomplete; this is asked
 * before it is sent for signing or recorded as signed on paper.
 */
export function amendmentProblem(input: {
  /** One kind, the amendment's kinds, or their stored spelling («lines,term») — each is asked in turn, lines first. */
  changeKind: string | readonly ChangeKind[]
  validFrom: Date | null
  hasBase: boolean
  changes: LineChange[]
  newEndDate: Date | null
  contractStart: Date | null
  contractEnd: Date | null
  clauseText: string | null
}): AmendmentProblem | null {
  const kinds = changeKindsOf(input.changeKind)
  for (const kind of kinds) {
    const problem = kindProblem(kind, input)
    if (problem) return problem
  }
  return null
}

function kindProblem(kind: ChangeKind, input: Omit<Parameters<typeof amendmentProblem>[0], "changeKind">): AmendmentProblem | null {
  if (kind === "lines") {
    if (!input.hasBase) return "NO_BASE_PROTOCOL"
    if (!input.validFrom) return "EFFECTIVE_REQUIRED"
    if (input.changes.length === 0) return "NO_CHANGE"
    return null
  }
  if (kind === "term") {
    if (!input.newEndDate) return "END_DATE_REQUIRED"
    if (input.contractStart && input.newEndDate.getTime() <= input.contractStart.getTime()) return "END_DATE_BEFORE_START"
    if (input.contractEnd && input.newEndDate.getTime() === input.contractEnd.getTime()) return "NO_CHANGE"
    return null
  }
  const text = input.clauseText?.trim() ?? ""
  if (!text) return "CLAUSE_REQUIRED"
  if (text.length > MAX_CLAUSE_CHARS) return "CLAUSE_TOO_LONG"
  return null
}

// ─── Words ──────────────────────────────────────────────────────────────────

export interface AmendmentText {
  /** One kind, the amendment's kinds, or their stored spelling: a paragraph each, numbered in their order. */
  changeKind: string | readonly ChangeKind[]
  validFrom: Date | null
  newEndDate: Date | null
  clauseText: string | null
  /** The protocol an amendment of lines changes. */
  baseNumber: number | null
  base: BaseLine[]
  lines: AmendmentLine[]
  vatRate: number
  currency: string
  /**
   * The base protocol's section discounts: an amendment of lines changes lines, not the discounts, and the protocol it
   * makes keeps them — so «was» and «becomes» are both counted under them. Absent — none.
   */
  discounts?: SectionDiscounts
}

const W = {
  az: {
    linesIntro: (date: string, n: number) => `${date} tarixindən ${n} nömrəli qiymət razılaşdırma protokolunun sətirləri aşağıdakı redaksiyada verilir:`,
    was: "əvvəl",
    added: "əlavə edilir",
    removed: "çıxarılır",
    total: (vat: string) => `Yekun (ƏDV ${vat} ilə)`,
    section: { one_time: "birdəfəlik xidmətlər", monthly: "aylıq xidmətlər" } as Record<LineSection, string>,
    becomes: (label: string, old: string, next: string) => `${label}: əvvəl ${old}, yeni ${next}.`,
    term: (date: string) => `Müqavilənin qüvvədə olma müddəti ${date} tarixinədək müəyyən edilir.`,
    rest: "Müqavilənin digər şərtləri dəyişməz qalır.",
  },
  ru: {
    linesIntro: (date: string, n: number) => `С ${date} строки протокола согласования цен № ${n} излагаются в следующей редакции:`,
    was: "было",
    added: "добавляется",
    removed: "исключается",
    total: (vat: string) => `Итого с НДС ${vat}`,
    section: { one_time: "разовые услуги", monthly: "ежемесячные услуги" } as Record<LineSection, string>,
    becomes: (label: string, old: string, next: string) => `${label}: было ${old}, станет ${next}.`,
    term: (date: string) => `Срок действия договора устанавливается до ${date}.`,
    rest: "Остальные условия договора остаются без изменений.",
  },
  en: {
    linesIntro: (date: string, n: number) => `From ${date}, the lines of price protocol No. ${n} read as follows:`,
    was: "was",
    added: "added",
    removed: "removed",
    total: (vat: string) => `Total incl. VAT ${vat}`,
    section: { one_time: "one-time services", monthly: "monthly services" } as Record<LineSection, string>,
    becomes: (label: string, old: string, next: string) => `${label}: was ${old}, becomes ${next}.`,
    term: (date: string) => `The term of the agreement is set until ${date}.`,
    rest: "All other terms of the agreement remain unchanged.",
  },
}

const vatText = (rate: number) => `${Math.round(rate * 10_000) / 100}%`

function lineValueText(line: AmendmentLineValue, currency: string): string {
  const unit = line.unit ? ` ${line.unit}` : ""
  if (line.quantity === null) return `${moneyText(line.unitPrice)} ${currency}${line.unit ? ` / ${line.unit}` : ""}`
  const amount = Math.round(line.quantity * line.unitPrice * 100) / 100
  return `${quantityText(line.quantity)}${unit} × ${moneyText(line.unitPrice)} ${currency} = ${moneyText(amount)} ${currency}`
}

/**
 * The amendment's numbered paragraphs — what it changes, then «the other terms stay». The signing text and the
 * PDF lay them out under the title and above the closing, without a table.
 */
export function amendmentParagraphs(input: AmendmentText, lang: DocLang): string[] {
  const w = W[lang]
  const out: string[] = []
  const kinds = changeKindsOf(input.changeKind)
  for (const kind of kinds) {
    const n = out.length + 1
    if (kind === "lines") {
      const changes = lineChanges(input.base, input.lines)
      const rows = changes.map((change) => {
        if (change.kind === "changed") return `— «${change.after.name}»: ${lineValueText(change.after, input.currency)} (${w.was}: ${lineValueText(change.before, input.currency)});`
        if (change.kind === "added") return `— ${w.added}: «${change.after.name}»: ${lineValueText(change.after, input.currency)};`
        return `— ${w.removed}: «${change.before.name}».`
      })
      const date = input.validFrom ? docDate(input.validFrom) : "…"
      const totals: string[] = []
      const label = w.total(vatText(input.vatRate))
      const scopes: Array<{ name: string; section?: LineSection; pick: (l: AmendmentLineValue) => boolean }> =
        hasSections(input.base) || hasSections(input.lines)
          ? LINE_SECTIONS.map((section) => ({ name: `${label}, ${w.section[section]}`, section, pick: (l: AmendmentLineValue) => sectionOf(l) === section }))
          : [{ name: label, pick: () => true }]
      for (const scope of scopes) {
        // A section's own discount; a protocol without sections has none (`discountsToStore`).
        const pct = scopes.length > 1 ? (input.discounts?.[scope.section ?? "one_time"] ?? 0) : 0
        const old = discountedTotals(input.base.filter(scope.pick), input.vatRate, pct).totalAmount
        const next = discountedTotals(input.lines.filter(scope.pick), input.vatRate, pct).totalAmount
        if (Math.round(old * 100) !== Math.round(next * 100)) {
          totals.push(w.becomes(scope.name, `${moneyText(old)} ${input.currency}`, `${moneyText(next)} ${input.currency}`))
        }
      }
      out.push([`${n}. ${w.linesIntro(date, input.baseNumber ?? 1)}`, ...rows, ...totals].join("\n"))
    } else if (kind === "term") {
      out.push(`${n}. ${w.term(input.newEndDate ? docDate(input.newEndDate) : "…")}`)
    } else {
      out.push(`${n}. ${(input.clauseText ?? "").trim() || "…"}`)
    }
  }
  out.push(`${out.length + 1}. ${w.rest}`)
  return out
}
