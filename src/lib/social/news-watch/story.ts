/**
 * One piece of news goes round the sites of Azerbaijan word for word: «Hikmət Hacıyev İranda Seyid Abbas Ərağçi ilə
 * görüşüb» stood on fifteen of them within the hour. It is one thing to read and to decide on, so it is one finding; the
 * others that printed it are named on it.
 */
import { foldFinding } from "@/lib/social/findings/model"

export interface Reprint { name: string; url: string }
export const REPRINTS_KEPT = 60

/** Words by their first five letters: Azerbaijani puts everything else at the end. Figures count whole. */
export const storyWords = (title: string): Set<string> => new Set(foldFinding(title).split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 2 || /\d/.test(word)).map((word) => word.slice(0, 5)))

/** Of a few words nothing can be said: «Bakıda yanğın» is another fire every week. */
export function sameStory(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size < 4 || b.size < 4) return false
  let shared = 0
  for (const word of a) if (b.has(word)) shared += 1
  // Different figures are different news: three poisoned yesterday, two today.
  const figures = (words: ReadonlySet<string>) => [...words].filter((word) => /^\d+$/.test(word))
  const [mine, theirs] = [figures(a), figures(b)]
  if (mine.length && theirs.length && !mine.some((one) => theirs.includes(one))) return false
  return shared / (a.size + b.size - shared) >= 0.6
}

export function readReprints(metadata: unknown): Reprint[] {
  const list = metadata && typeof metadata === "object" ? (metadata as Record<string, unknown>).reprints : null
  return Array.isArray(list) ? list.flatMap((one) => (one && typeof one === "object" && typeof one.name === "string" && typeof one.url === "string" && /^https:\/\//.test(one.url) ? [{ name: one.name, url: one.url }] : [])) : []
}
