/**
 * The links in a piece of plain text — an address someone typed or pasted into a task's
 * description or a message (client of Zeytun via the owner, 2026-12-15: «в задачах, которые
 * пишут, при открытии не бывают гиперссылкой»).
 *
 * Nothing is stored: the text stays as written, and each screen finds the links when it shows
 * it. So every description and message written before this day has its links too.
 *
 * What counts as a link:
 * - `http://…` and `https://…`;
 * - `www.…` (opened as https);
 * - a bare address on a common top-level domain — `zeytun.az`, `instagram.com/zeytun` — and only
 *   those (`TLDS`): `banner.png`, `v1.2` or `fayl.pdf` stay text;
 * - an e-mail address (opened as mailto:).
 * Punctuation that ends a sentence is not part of the address («baxın: zeytun.az.»), nor is a
 * closing bracket the address did not open.
 *
 * Shared by the server-free editor plugin and the React text, so it has no dependencies.
 */

export interface TextLink {
  /** Where the address starts and ends in the text (end is exclusive). */
  start: number
  end: number
  /** The address as written. */
  text: string
  /** Where it opens: always http(s): or mailto:. */
  href: string
}

/** Top-level domains a bare address (no `http`, no `www`) must end with to count as a link. */
const TLDS = [
  "az", "com", "net", "org", "ru", "io", "info", "me", "co", "ai", "app", "dev", "tr", "uk", "de", "eu", "us",
  "ge", "kz", "uz", "by", "ua", "edu", "gov", "biz", "tv", "link", "site", "online", "store", "shop", "pro",
].join("|")

const LABEL = String.raw`[\p{L}\p{N}](?:[\p{L}\p{N}\-]*[\p{L}\p{N}])?`
// Anything an address may hold: not a space, an angle bracket, a quote or a backtick.
const REST = "[^\\s<>\"'`]"
const SCHEME = String.raw`https?:\/\/${REST}+`
const EMAIL = String.raw`[\p{L}\p{N}._%+\-]+@${LABEL}(?:\.${LABEL})*\.\p{L}{2,}(?![\p{L}\p{N}\-])`
const WWW = String.raw`www\.${LABEL}(?:\.${LABEL})+${REST}*`
const BARE = String.raw`${LABEL}(?:\.${LABEL})*\.(?:${TLDS})(?![\p{L}\p{N}\-])(?:[/?#]${REST}*)?`
// An address starts where a word could: not inside a word, a path or another address.
const LINK = new RegExp(String.raw`(?<![\p{L}\p{N}_@.\-/])(?:(${SCHEME})|(${EMAIL})|(${WWW})|(${BARE}))`, "giu")

const SENTENCE_END = /[.,;:!?'"»“”’…]/u
const PAIRS: Record<string, string> = { ")": "(", "]": "[", "}": "{" }

const count = (text: string, char: string) => text.split(char).length - 1

/** The address without what ends the sentence around it. */
function trimTail(address: string): string {
  let out = address
  for (;;) {
    const last = out[out.length - 1]
    if (!last) return out
    if (SENTENCE_END.test(last)) { out = out.slice(0, -1); continue }
    const opening = PAIRS[last]
    // «(https://az.wikipedia.org/wiki/Bakı_(şəhər))» keeps the bracket it opened, not the outer one.
    if (opening && count(out, last) > count(out, opening)) { out = out.slice(0, -1); continue }
    return out
  }
}

function hrefOf(address: string, kind: "scheme" | "email" | "www" | "bare"): string | null {
  const href = kind === "scheme" ? address : kind === "email" ? `mailto:${address}` : `https://${address}`
  try {
    const url = new URL(href)
    if (url.protocol === "mailto:") return href
    if ((url.protocol === "http:" || url.protocol === "https:") && url.hostname) return href
  } catch {
    // Not an address after all.
  }
  return null
}

/** The links in the text, left to right. */
export function findTextLinks(text: string): TextLink[] {
  const links: TextLink[] = []
  if (!text) return links
  for (const match of text.matchAll(LINK)) {
    const kind = match[1] ? "scheme" : match[2] ? "email" : match[3] ? "www" : "bare"
    const address = kind === "email" ? match[0] : trimTail(match[0])
    // «https://» with nothing after it is a word about addresses, not one.
    if (kind === "scheme" && !/^https?:\/\/[^/?#]/iu.test(address)) continue
    const href = hrefOf(address, kind)
    if (!href) continue
    links.push({ start: match.index, end: match.index + address.length, text: address, href })
  }
  return links
}

/** Classes of a link inside task text: the brand colour, underlined, and a long address wraps. */
export const TEXT_LINK_CLASSES = "cursor-pointer text-primary underline underline-offset-2 [overflow-wrap:anywhere] hover:opacity-80"
