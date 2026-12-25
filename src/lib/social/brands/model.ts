/**
 * One brand as the client knows it (owner 2026-12-25, docs/mockups/social-monitoring, «Brendlər»): its spellings, what is
 * not about it, its own pages, where it is looked for. Underneath these are aliases, a scenario and sources — three
 * places that used to be edited apart, so a word added in one was never searched. No imports: the screen uses it too.
 */
export const COMMENT_PLACES = ["facebook", "instagram", "tiktok"] as const
export const MAX_WORDS = 10
export const MAX_NOT = 40
export const MAX_PAGES = 10
export const MAX_WORD_LENGTH = 100

export interface BrandAlias { kind: string; value: string; isNegative: boolean }
export interface BrandSearch { topics: readonly string[]; keywords: readonly string[]; hashtags: readonly string[] }

/** A word people write; a domain or a context word is kept but is not one. */
const SEARCHED = new Set(["NAME", "TRANSLITERATION", "INFLECTION", "TYPO", "HASHTAG", "HANDLE"])

/** «#ArazMarket», «araz market» and «Araz-Market» are one spelling. */
export const wordKey = (value: string): string =>
  value.normalize("NFKC").toLowerCase().replace(/\u0307/g, "").replace(/[^\p{L}\p{N}]+/gu, "")

export const isSearchedAlias = (alias: BrandAlias): boolean => !alias.isNegative && SEARCHED.has(alias.kind)
export const isNotAlias = (alias: BrandAlias): boolean => alias.isNegative || alias.kind === "NEGATIVE"

const bare = (value: string): string => value.trim().replace(/^[#@]+/, "").trim()

/** First come, first kept; words that differ only by spaces or signs are one. */
export function distinct(words: readonly string[]): string[] {
  const seen = new Set<string>()
  return words.map((word) => word.trim()).filter((word) => {
    const key = wordKey(word)
    if (!key || seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** In the order they are searched; what was only recognized so far comes after. */
export function brandWords(name: string, aliases: readonly BrandAlias[], search: BrandSearch | null): string[] {
  const known = aliases.filter(isSearchedAlias)
  const plain = [...(search?.topics ?? []), ...(search?.keywords ?? []), ...known.filter((alias) => alias.kind !== "HASHTAG").map((alias) => alias.value), name].map(bare)
  // A tag is shown as a tag only when nobody writes it as a word.
  const tags = [...(search?.hashtags ?? []), ...known.filter((alias) => alias.kind === "HASHTAG").map((alias) => alias.value)].map((tag) => `#${bare(tag)}`)
  return distinct([...plain, ...tags])
}

export const notWords = (aliases: readonly BrandAlias[], exclusions: readonly string[]): string[] =>
  distinct([...aliases.filter(isNotAlias).map((alias) => alias.value), ...exclusions])

/**
 * What is searched for these words. The first one is the main query; other known writings of a kept word stay, after the
 * words themselves. The name is always among them.
 */
export function searchOf(name: string, words: readonly string[], before: BrandSearch | null): { topics: string[]; keywords: string[]; hashtags: string[] } {
  const all = distinct([...words, name])
  const kept = new Set(all.map(wordKey))
  const same = (value: string) => kept.has(wordKey(value))
  const chosen = all.filter((word) => !word.startsWith("#"))
  const lower = (value: string) => value.trim().toLowerCase()
  const have = new Set(chosen.map(lower))
  const others = [...(before?.topics ?? []), ...(before?.keywords ?? [])].filter((word) => same(word) && !have.has(lower(word)) && have.add(lower(word)))
  return {
    topics: [],
    keywords: [...chosen, ...others],
    hashtags: [...new Set([...all.filter((word) => word.startsWith("#")).map(bare), ...(before?.hashtags ?? []).filter(same)])],
  }
}

const HOSTS: Record<string, string> = { "instagram.com": "instagram", "facebook.com": "facebook", "fb.com": "facebook", "tiktok.com": "tiktok", "youtube.com": "youtube", "x.com": "twitter", "twitter.com": "twitter", "t.me": "telegram", "vk.com": "vkontakte" }

/** The address of a page as a person pastes it: with or without «https://». Null when it is not one. */
export function readPage(value: string): { place: string; url: string } | null {
  const text = value.trim()
  if (!text || /\s/.test(text) || text.length > 500) return null
  try {
    const url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`)
    const host = url.hostname.toLowerCase().replace(/^(www|m|mobile|web)\./, "")
    if (!host.includes(".") || url.username || url.password || url.port) return null
    const place = HOSTS[host] ?? "web"
    if (place !== "web" && url.pathname.replace(/\/+$/, "") === "") return null
    return { place, url: `https://${url.host}${url.pathname.replace(/\/+$/, "")}${host === "facebook.com" && url.searchParams.get("id") ? `?id=${encodeURIComponent(url.searchParams.get("id")!)}` : ""}` }
  } catch { return null }
}
