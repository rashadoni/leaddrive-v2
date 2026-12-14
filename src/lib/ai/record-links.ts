/**
 * Links in Da Vinci's answer (owner, 2026-12-14: «никаких ссылок не видел. так и задумано либо забыл»).
 *
 * The model never writes an address. Every record a tool returned in this turn carries a short mark (`r3`); the model
 * puts the mark behind the name — `[Nur Klinikası](r3)` — and the server turns it into the record's page. A mark it
 * made up, and any other address, loses the link and keeps the name: an answer cannot lead a person out of the CRM or
 * to a record nobody read. A page named earlier in the same conversation may be named again.
 */
const LINK = /\[([^\][]+)\]\(([^()\s]*)\)/g
export const INTERNAL_PATH = /^\/(?!\/)[A-Za-z0-9/_?=&%.-]+$/

export class RecordLinks {
  private readonly pages: string[] = []
  private readonly marks = new Map<string, string>()

  constructor(private readonly earlier: string = "") {}

  /** The record's mark for this turn; the same page keeps its mark. */
  mark(page: string): string {
    const known = this.marks.get(page)
    if (known) return known
    this.pages.push(page)
    const mark = `r${this.pages.length}`
    this.marks.set(page, mark)
    return mark
  }

  /**
   * `reveal` puts the customers' names back (src/lib/ai/pii-masker.ts). The model sees them as `[COMPANY_1]`, and
   * «[COMPANY_1](r3)» would lose its brackets with the mask, so they are doubled first.
   */
  resolve(reply: string, reveal: (text: string) => string = (text) => text): string {
    const shown = reveal(reply.replace(/(?<!\[)(\[[A-Z]+_\d+\])(?=\(r\d+\))/g, "[$1]"))
    return shown.replace(LINK, (_whole, name: string, target: string) => {
      const page = /^r\d+$/.test(target) ? this.pages[Number(target.slice(1)) - 1]
        : INTERNAL_PATH.test(target) && (this.marks.has(target) || this.earlier.includes(`](${target})`)) ? target : undefined
      return page ? `[${name}](${page})` : name
    // A name with brackets of its own is not a link, and its mark is nobody's to read.
    }).replace(/(?<=\])\(r\d+\)/g, "")
  }
}

/** What is shown while the answer is being written: a link not finished yet is only its name. */
export const withoutOpenLink = (text: string): string => text.replace(/\[([^\][]*)(?:\](?:\([^)]*)?)?$/, "$1").replace(/\[([^\][]+)\]\(r\d+\)/g, "$1").replace(/\(r\d*\)?$/, "")
