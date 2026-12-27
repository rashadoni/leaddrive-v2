/**
 * One piece of news goes round the sites of Azerbaijan, word for word or nearly: «Cəlilabadda taxıl anbarı yanır»,
 * «Cəlilabaddakı güclü yanğın söndürüldü». It is one thing to read and to decide on, so it is one finding; the others that
 * printed it stand on it with their own headlines, so nothing is hidden. Weighed on 245 items about accidents of three days
 * (2026-12-27).
 */
import { foldFinding } from "@/lib/social/findings/model"
import { placesIn } from "./abroad"

export interface Reprint { name: string; url: string; title: string }
export const REPRINTS_KEPT = 60
const TITLE_AT_MOST = 160

const NUMBERS: Record<string, string> = { bir: "1", iki: "2", uc: "3", dord: "4", bes: "5", alti: "6", yeddi: "7", sekkiz: "8", doqquz: "9", on: "10" }
/** «Baş verib», «video», «yenilənib»: in every headline and about none. */
const FILLER = new Set(["olub", "oldu", "olan", "bas", "verib", "verdi", "veren", "ile", "bagli", "ucun", "haqqi", "foto", "video", "fotol", "yenil", "canli", "tecil", "son", "deqiq", "rayon", "sehər", "seher", "erazi", "xeber", "melum", "resmi", "гость", "фото", "видео", "район", "город"])

export interface Story { words: Set<string>; figures: Set<string>; districts: Set<string>; wide: boolean }
const partsOf = (text: string): string[] => foldFinding(text.replace(/&\w+;/g, " ")).split(/[^\p{L}\p{N}]+/u).filter(Boolean).map((word) => NUMBERS[word] ?? word)
/** By their first five letters: Azerbaijani puts everything else at the end. */
const stem = (word: string) => word.slice(0, 5)
/** `names` — the brand's own: its words stand in every piece about it and tell none from another. */
export function storyOf(title: string, names: readonly string[] = []): Story {
  const own = new Set(names.flatMap(partsOf).map(stem))
  const all = partsOf(title)
  return {
    words: new Set(all.filter((word) => word.length > 2 && !/^\d+$/.test(word)).map(stem).filter((word) => !FILLER.has(word) && !own.has(word))),
    figures: new Set(all.filter((word) => /^\d+$/.test(word))),
    ...placesIn(title),
  }
}

const common = (a: ReadonlySet<string>, b: ReadonlySet<string>): number => [...a].filter((one) => b.has(one)).length

export function sameStory(a: Story, b: Story): boolean {
  const here = common(a.districts, b.districts)
  // A fire in Bərdə and a fire in İsmayıllı are told in the same words.
  if (a.districts.size && b.districts.size && !here) return false
  // Different figures are different news: three poisoned yesterday, two today.
  if (a.figures.size && b.figures.size && !common(a.figures, b.figures)) return false
  const shared = common(a.words, b.words)
  // «Naxçıvanda» and «Xırdalanda» may be two events, «Naxçıvanda» and «Babəkdə» one: then more of the words must agree.
  if (!here && ((a.districts.size && b.wide) || (b.districts.size && a.wide)) && shared < 4) return false
  // Of one or two words nothing can be said, unless one of them is the district: «Bakıda yanğın» is another fire every week.
  return shared >= (here ? 2 : 3) && shared / Math.min(a.words.size, b.words.size) >= (here ? 0.5 : 0.6)
}

export const reprintOf = (name: string, url: string, title: string): Reprint => ({ name, url, title: title.slice(0, TITLE_AT_MOST) })
export function readReprints(metadata: unknown): Reprint[] {
  const list = metadata && typeof metadata === "object" ? (metadata as Record<string, unknown>).reprints : null
  return Array.isArray(list) ? list.flatMap((one) => (one && typeof one === "object" && typeof one.name === "string" && typeof one.url === "string" && /^https:\/\//.test(one.url) ? [{ name: one.name, url: one.url, title: typeof one.title === "string" ? one.title : "" }] : [])) : []
}
