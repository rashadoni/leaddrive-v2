/**
 * A line the order already has is not a second line.
 *
 * Call e92a3909 (TS-1019, pharmacy 443, 2026-12-15): the station held thirteen lines with their 1C products, and the
 * model's final save named the same thirteen in words alone. The station keys a line by its product, so each wording
 * became a line of its own; the order and the list the pharmacy got in WhatsApp had twenty-six lines, thirteen of them
 * «qiyməti menecer bildirəcək». Two lines worded alike, of one quantity and unit, are one line: the one with a
 * product the catalog knows, and of two products the one whose name carries the numbers the caller said
 * («Konkor 5 mq № 30» — the № 30 box, not the № 50 one).
 */
type Line = { spoken: string; quantity: number; unit: string; externalId?: string | null }

const worded = (line: Line) =>
  `${line.spoken.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()}\n${line.quantity}\n${line.unit.trim().toLowerCase()}`
const numbers = (text: string) => text.match(/\d+(?:[.,]\d+)?/gu)?.map((n) => n.replace(",", ".")) ?? []

/** The lines with each repeated wording once, where its first one stood. */
export function withoutRepeats<T extends Line>(lines: readonly T[], nameOf: (externalId: string) => string | null): T[] {
  const kept = new Map<string, T>()
  const fit = (line: T) => {
    const name = line.externalId ? nameOf(line.externalId) : null
    if (!name) return -1
    const own = numbers(name)
    return numbers(line.spoken).filter((n) => own.includes(n)).length
  }
  for (const line of lines) {
    const key = worded(line), known = kept.get(key)
    if (!known) kept.set(key, line)
    else if (fit(line) > fit(known)) kept.set(key, line)
  }
  return lines.length === kept.size ? [...lines] : [...kept.values()]
}
