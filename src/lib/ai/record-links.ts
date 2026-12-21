/**
 * Links in Da Vinci's answer (owner, 2026-12-14: «никаких ссылок не видел. так и задумано либо забыл»).
 *
 * The model never writes an address. Every record a tool returned in this turn carries a short mark (`r3`); the model
 * puts the mark behind the name — `[Nur Klinikası](r3)` — and the server turns it into the record's page. A mark it
 * made up, and any other address, loses the link and keeps the name: an answer cannot lead a person out of the CRM or
 * to a record nobody read. A page named earlier in the same conversation may be named again.
 */
const MASK = "\\[[A-Z]+_\\d+\\]"
/** Links whose name is one mask, a bracketed text with masks in it, or a text that opens with a mask. */
const LINK = new RegExp(`(?:(${MASK})|\\[((?:${MASK}|[^\\][\\n])+)\\]|(${MASK}[^\\][\\n]*)\\])\\(([^()\\s]*)\\)`, "g")
/** The mark put after a bold name instead of on it: `**Name** ([r2](r2))`, `**Name** (r2)`. */
const MARK_AFTER_NAME = new RegExp(`\\*\\*((?:${MASK}|(?!\\(r\\d+\\))[^*\\][\\n])+)\\*\\*\\s*\\((?:\\[r\\d+\\]\\()?(r\\d+)\\)\\)?`, "g")
export const INTERNAL_PATH = /^\/(?!\/)[A-Za-z0-9/_?=&%.-]+$/

export class RecordLinks {
  private readonly pages: string[] = []
  private readonly marks = new Map<string, string>()
  private readonly names = new Map<string, string>()

  constructor(private readonly earlier: string = "") {}

  /** The record's mark for this turn; the same page keeps its mark. The name, when given, stands in for a bare mark. */
  mark(page: string, name?: string | null): string {
    const clean = name?.replace(/[\[\]\n]/g, " ").replace(/ {2,}/g, " ").trim()
    if (clean && !this.names.has(page)) this.names.set(page, clean)
    const known = this.marks.get(page)
    if (known) return known
    this.pages.push(page)
    const mark = `r${this.pages.length}`
    this.marks.set(page, mark)
    return mark
  }

  private page(target: string): string | undefined {
    if (/^r\d+$/.test(target)) return this.pages[Number(target.slice(1)) - 1]
    return INTERNAL_PATH.test(target) && (this.marks.has(target) || this.earlier.includes(`](${target})`)) ? target : undefined
  }

  /**
   * The reply as the person reads it: names revealed, marks turned into pages.
   *
   * The model sees customers' names masked — `[COMPANY_1]` (src/lib/ai/pii-masker.ts) — and writes them into links as it
   * can: `[[COMPANY_1] / CRM](r1)`, `[COMPANY_1](r1)`, and, sparing a bracket, `[COMPANY_1] / CRM](r1)`. All three are
   * the same link, so links are read while the masks still stand and `reveal` comes after. Whatever looks like a link
   * once the names are revealed came out of somebody's name, and stays a name.
   */
  resolve(reply: string, reveal: (text: string) => string = (text) => text): string {
    const links: string[] = []
    const held = reply.replace(MARK_AFTER_NAME, "**[$1]($2)**").replace(LINK, (_whole, masked, bracketed, spared, target: string) => {
      const name: string = masked ?? bracketed ?? spared
      const page = this.page(target)
      if (!page) return name
      // The mark is the server's word, not the person's.
      if (/^r\d+$/.test(name)) { links.push(`[↗](${page})`); return `\uE000${links.length - 1}\uE001` }
      links.push(`[${reveal(name).replace(/[\[\]\n]/g, " ").replace(/ {2,}/g, " ").trim()}](${page})`)
      return `\uE000${links.length - 1}\uE001`
    })
    return reveal(held)
      .replace(/\[([^\][]+)\]\([^()\s]*\)/g, "$1")
      // A mark left without its name is nobody's to read.
      .replace(/(?<=\])\(r\d+\)/g, "")
      .replace(/ ?\((r\d+)\)/g, (whole, mark: string) => (this.page(mark) ? "" : whole))
      // A mark written as a word («r4 və r5 eyni adla», 2026-12-21) is the record it stands for: its name, linked.
      .replace(/(?<![\p{L}\d_/[(])r(\d+)(?![\p{L}\d_])/gu, (whole, n: string) => {
        const page = this.pages[Number(n) - 1]
        if (!page) return whole
        links.push(`[${this.names.get(page) ?? "↗"}](${page})`)
        return `\uE000${links.length - 1}\uE001`
      })
      .replace(/\uE000(\d+)\uE001/g, (_whole, n: string) => links[Number(n)])
  }
}

/** What is shown while the answer is being written: a link not finished yet is only its name. */
/** The name a tool row, match or record carries, whichever field its kind keeps it in. */
export function recordName(fields: Record<string, unknown> | null | undefined): string | null {
  for (const key of ["name", "title", "fullName", "subject", "invoiceNumber", "quoteNumber", "ticketNumber"]) {
    const value = fields?.[key]
    if (typeof value === "string" && value.trim()) return value
  }
  return null
}

export const withoutOpenLink = (text: string): string => text.replace(/\[([^\][]*)(?:\](?:\([^)]*)?)?$/, "$1").replace(/\[([^\][]+)\]\(r\d+\)/g, "$1").replace(/\(r\d*\)?$/, "")
